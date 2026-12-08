import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudSun,
  FlaskConical,
  History,
  Info,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Sprout,
  TrendingUp,
} from 'lucide-react';
import { PageTransition } from '@/components/common/PageTransition';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import {
  FarmerParcelSummary,
  recommendationService,
} from '../services/recommendation.service';
import {
  AgronomicScoredCandidate,
  DecisionFeedbackStatus,
  EvidenceQualityMeta,
  RecommendationHistorySummary,
  RecommendationRunResponse,
  SeasonOption,
} from '../types';

const SEASONS: SeasonOption[] = ['Kharif', 'Rabi', 'Summer', 'Year-round'];
const MONTHS = [
  { value: '', label: 'Auto (Full Season)' },
  { value: '1', label: 'January (1)' },
  { value: '2', label: 'February (2)' },
  { value: '3', label: 'March (3)' },
  { value: '4', label: 'April (4)' },
  { value: '5', label: 'May (5)' },
  { value: '6', label: 'June (6)' },
  { value: '7', label: 'July (7)' },
  { value: '8', label: 'August (8)' },
  { value: '9', label: 'September (9)' },
  { value: '10', label: 'October (10)' },
  { value: '11', label: 'November (11)' },
  { value: '12', label: 'December (12)' },
];

const IRRIGATION_OPTIONS = ['', 'Rainfed', 'Canal', 'Borewell', 'Drip', 'Sprinkler'];

function formatFreshnessBadge(meta: EvidenceQualityMeta) {
  if (meta.freshnessStatus === 'missing') {
    return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
  }
  if (meta.reliabilityTier === 'lab-measured' || meta.reliabilityTier === 'official-census') {
    return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
  }
  return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const maybeResp = err as { response?: { data?: { message?: unknown } }; message?: unknown };
    const apiMsg = maybeResp.response?.data?.message;
    if (typeof apiMsg === 'string' && apiMsg.trim()) return apiMsg;
    if (Array.isArray(apiMsg) && apiMsg.length > 0) return apiMsg.map(String).join(', ');
    if (typeof maybeResp.message === 'string' && maybeResp.message.trim()) return maybeResp.message;
  }
  return fallback;
}

function ScoreBar({ label, score }: { label: string; score: number | null }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-text-secondary">{label}</span>
        <span className="font-mono font-medium text-text-primary">
          {score !== null ? `${score}/100` : 'Unavailable'}
        </span>
      </div>
      <div className="h-2 rounded-full bg-surface border border-border overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${
            score === null
              ? 'bg-transparent'
              : score >= 75
                ? 'bg-emerald-500'
                : score >= 50
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
          }`}
          style={{ width: `${score !== null ? Math.min(100, Math.max(4, score)) : 0}%` }}
        />
      </div>
    </div>
  );
}

export function CropRecommendationPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialParcelId = searchParams.get('parcelId') || '';

  const [parcels, setParcels] = useState<FarmerParcelSummary[]>([]);
  const [selectedParcelId, setSelectedParcelId] = useState<string>(initialParcelId);
  const [season, setSeason] = useState<SeasonOption>('Kharif');
  const [sowingMonth, setSowingMonth] = useState<string>('');
  const [irrigationOverride, setIrrigationOverride] = useState<string>('');
  const [language, setLanguage] = useState<'en' | 'kn'>('en');
  const [includeMarketSignals, setIncludeMarketSignals] = useState(true);

  const [showSoilCard, setShowSoilCard] = useState(false);
  const [shcPh, setShcPh] = useState('');
  const [shcCarbon, setShcCarbon] = useState('');
  const [shcSoilType, setShcSoilType] = useState('');
  const [shcN, setShcN] = useState('');
  const [shcP, setShcP] = useState('');
  const [shcK, setShcK] = useState('');
  const [shcLabName, setShcLabName] = useState('');
  const [shcSampledAt, setShcSampledAt] = useState('');

  const [loadingParcels, setLoadingParcels] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyWarning, setHistoryWarning] = useState<string | null>(null);
  const [run, setRun] = useState<RecommendationRunResponse | null>(null);
  const [history, setHistory] = useState<RecommendationHistorySummary[]>([]);
  const [showIneligible, setShowIneligible] = useState(false);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, DecisionFeedbackStatus>>({});
  const [submittingFeedbackId, setSubmittingFeedbackId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingParcels(true);
      try {
        const [parcelsRes, historyRes] = await Promise.allSettled([
          recommendationService.listOwnedParcels(),
          recommendationService.getHistory(undefined, 8),
        ]);
        if (!active) return;
        if (parcelsRes.status === 'rejected') {
          throw parcelsRes.reason;
        }
        setParcels(parcelsRes.value);
        if (historyRes.status === 'fulfilled') {
          setHistory(historyRes.value);
          setHistoryWarning(null);
        } else {
          setHistory([]);
          setHistoryWarning('Past recommendation snapshots could not be loaded right now.');
        }
        if (parcelsRes.value.length > 0) {
          setSelectedParcelId((prev) => prev || parcelsRes.value[0].id);
        }
      } catch (err: unknown) {
        if (active) setError(extractErrorMessage(err, 'Failed to load farm parcels.'));
      } finally {
        if (active) setLoadingParcels(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectedParcel = useMemo(
    () => parcels.find((p) => p.id === selectedParcelId) || null,
    [parcels, selectedParcelId],
  );

  const handleAnalyze = async () => {
    if (!selectedParcelId) {
      setError('Select a registered farm parcel first.');
      return;
    }
    setError(null);
    setAnalyzing(true);
    try {
      const hasSoilCardInputs =
        showSoilCard &&
        (shcPh.trim() ||
          shcCarbon.trim() ||
          shcSoilType.trim() ||
          shcN.trim() ||
          shcP.trim() ||
          shcK.trim() ||
          shcLabName.trim());
      const soilHealthCard = hasSoilCardInputs
        ? {
            pH: shcPh.trim() ? Number(shcPh) : undefined,
            organicCarbonPct: shcCarbon.trim() ? Number(shcCarbon) : undefined,
            soilType: shcSoilType.trim() || undefined,
            nitrogenKgHa: shcN.trim() ? Number(shcN) : undefined,
            phosphorusKgHa: shcP.trim() ? Number(shcP) : undefined,
            potassiumKgHa: shcK.trim() ? Number(shcK) : undefined,
            labName: shcLabName.trim() || undefined,
            sampledAt: shcSampledAt.trim() || undefined,
          }
        : undefined;

      const result = await recommendationService.analyzeParcel({
        parcelId: selectedParcelId,
        season,
        sowingMonth: sowingMonth ? Number(sowingMonth) : undefined,
        irrigationTypeOverride: irrigationOverride || undefined,
        language,
        includeMarketSignals,
        soilHealthCard,
      });

      setRun(result);
      setFeedbackMap({});
      setSearchParams({ parcelId: selectedParcelId });
      try {
        const refreshedHistory = await recommendationService.getHistory(undefined, 8);
        setHistory(refreshedHistory);
        setHistoryWarning(null);
      } catch {
        setHistoryWarning('Current analysis succeeded, but saved snapshot list could not be refreshed.');
      }
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Unable to run agronomic recommendation analysis.'));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleLoadHistoryRun = async (runId: string) => {
    setError(null);
    setAnalyzing(true);
    try {
      const loaded = await recommendationService.getRun(runId);
      setRun(loaded);
      setFeedbackMap({});
      setSelectedParcelId(loaded.parcelId);
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Unable to load historical recommendation snapshot.'));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFeedback = async (
    candidate: AgronomicScoredCandidate,
    status: DecisionFeedbackStatus,
  ) => {
    if (!run) return;
    setSubmittingFeedbackId(candidate.cropId);
    try {
      await recommendationService.submitFeedback({
        runId: run.runId,
        cropId: candidate.cropId,
        decisionStatus: status,
      });
      setFeedbackMap((prev) => ({ ...prev, [candidate.cropId]: status }));
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Could not record farmer feedback.'));
    } finally {
      setSubmittingFeedbackId(null);
    }
  };

  return (
    <PageTransition className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/30 text-xs font-semibold text-primary mb-2">
            <Sprout className="w-3.5 h-3.5" />
            Hybrid Agronomic Suitability Engine
          </div>
          <h1 className="text-3xl font-bold font-heading text-text-primary">
            Crop Recommendation Workbench
          </h1>
          <p className="text-sm text-text-secondary mt-1 max-w-3xl">
            Deterministic agronomic suitability scoring built from parcel location, SoilGrids / Soil Health Card evidence, crop rotation history, and water compatibility. Market APMC spot prices are shown separately and never distort agronomic eligibility.
          </p>
        </div>

        <Link to={ROUTES.FARM}>
          <Button variant="outline" size="sm" className="gap-2">
            <MapPin className="w-4 h-4" />
            Manage Farm Parcels
          </Button>
        </Link>
      </div>

      {error && (
        <div className="glass rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex items-start gap-3 text-sm text-rose-200">
          <AlertTriangle className="w-5 h-5 shrink-0 text-rose-400 mt-0.5" />
          <div>{error}</div>
        </div>
      )}

      {/* Analysis Configuration Panel */}
      <div className="glass rounded-2xl border border-border p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Farm Parcel</label>
            {loadingParcels ? (
              <div className="h-10 rounded-lg bg-surface border border-border animate-pulse" />
            ) : (
              <select
                value={selectedParcelId}
                onChange={(e) => setSelectedParcelId(e.target.value)}
                className="w-full h-10 rounded-lg bg-surface border border-border px-3 text-sm text-text-primary"
              >
                {parcels.length === 0 && <option value="">No registered parcels</option>}
                {parcels.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.parcelName} {p.district ? `(${p.district})` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Target Season</label>
            <select
              value={season}
              onChange={(e) => setSeason(e.target.value as SeasonOption)}
              className="w-full h-10 rounded-lg bg-surface border border-border px-3 text-sm text-text-primary"
            >
              {SEASONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Sowing Month</label>
            <select
              value={sowingMonth}
              onChange={(e) => setSowingMonth(e.target.value)}
              className="w-full h-10 rounded-lg bg-surface border border-border px-3 text-sm text-text-primary"
            >
              {MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">
              Irrigation {selectedParcel?.irrigationType ? `(Saved: ${selectedParcel.irrigationType})` : ''}
            </label>
            <select
              value={irrigationOverride}
              onChange={(e) => setIrrigationOverride(e.target.value)}
              className="w-full h-10 rounded-lg bg-surface border border-border px-3 text-sm text-text-primary"
            >
              <option value="">Use Parcel Default</option>
              {IRRIGATION_OPTIONS.filter(Boolean).map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Explanation Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'kn')}
              className="w-full h-10 rounded-lg bg-surface border border-border px-3 text-sm text-text-primary"
            >
              <option value="en">English</option>
              <option value="kn">ಕನ್ನಡ (Kannada)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-border/60">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => setShowSoilCard((v) => !v)}
              className="inline-flex items-center gap-2 text-xs font-semibold text-primary hover:underline"
            >
              <FlaskConical className="w-4 h-4" />
              {showSoilCard ? 'Hide Lab Soil Health Card Override' : 'Add Soil Health Card Lab Readings (Optional)'}
            </button>

            <label className="inline-flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={includeMarketSignals}
                onChange={(e) => setIncludeMarketSignals(e.target.checked)}
                className="rounded border-border"
              />
              Include separate APMC Market Price Panel
            </label>
          </div>

          <Button
            onClick={handleAnalyze}
            disabled={analyzing || parcels.length === 0}
            className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold px-6"
          >
            {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {analyzing ? 'Evaluating Crops...' : 'Run Agronomic Analysis'}
          </Button>
        </div>

        {showSoilCard && (
          <div className="rounded-xl bg-surface/60 border border-border p-4 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label htmlFor="shc-ph" className="text-xs text-text-secondary">Lab pH (0 - 14)</label>
              <input
                id="shc-ph"
                type="number"
                step="0.1"
                min="0"
                max="14"
                placeholder="e.g. 6.4"
                value={shcPh}
                onChange={(e) => setShcPh(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-oc" className="text-xs text-text-secondary">Organic Carbon (%)</label>
              <input
                id="shc-oc"
                type="number"
                step="0.01"
                min="0"
                max="20"
                placeholder="e.g. 0.72"
                value={shcCarbon}
                onChange={(e) => setShcCarbon(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-soil-type" className="text-xs text-text-secondary">Soil Texture / Type</label>
              <input
                id="shc-soil-type"
                type="text"
                placeholder="e.g. Red Loamy, Black Clay"
                value={shcSoilType}
                onChange={(e) => setShcSoilType(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-lab-name" className="text-xs text-text-secondary">Laboratory / KVK Name</label>
              <input
                id="shc-lab-name"
                type="text"
                placeholder="e.g. Mandya Soil Lab"
                value={shcLabName}
                onChange={(e) => setShcLabName(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-n" className="text-xs text-text-secondary">Available N (kg/ha)</label>
              <input
                id="shc-n"
                type="number"
                step="1"
                min="0"
                max="2000"
                placeholder="e.g. 240"
                value={shcN}
                onChange={(e) => setShcN(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-p" className="text-xs text-text-secondary">Available P (kg/ha)</label>
              <input
                id="shc-p"
                type="number"
                step="1"
                min="0"
                max="1000"
                placeholder="e.g. 28"
                value={shcP}
                onChange={(e) => setShcP(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-k" className="text-xs text-text-secondary">Available K (kg/ha)</label>
              <input
                id="shc-k"
                type="number"
                step="1"
                min="0"
                max="3000"
                placeholder="e.g. 195"
                value={shcK}
                onChange={(e) => setShcK(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="shc-sampled" className="text-xs text-text-secondary">Sampled Date</label>
              <input
                id="shc-sampled"
                type="date"
                value={shcSampledAt}
                onChange={(e) => setShcSampledAt(e.target.value)}
                className="w-full h-9 rounded-lg bg-background border border-border px-3 text-sm text-text-primary"
              />
            </div>
          </div>
        )}
      </div>

      {/* Results View */}
      {run && (
        <div className="space-y-6">
          {(run.abstained || (run.missingInputs && run.missingInputs.length > 0)) && (
            <div
              role="status"
              className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 space-y-2 text-sm text-text-primary"
            >
              <div className="flex items-center gap-2 font-semibold text-amber-300">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                {run.abstained
                  ? 'Recommendation Abstained — Insufficient Verified Parcel Inputs'
                  : 'Partial Parcel Inputs — Review Missing Fields'}
              </div>
              {run.reason && <p className="text-xs text-text-secondary">{run.reason}</p>}
              {run.missingInputs && run.missingInputs.length > 0 && (
                <p className="text-xs text-amber-200">
                  Missing inputs: {run.missingInputs.join(', ')}
                </p>
              )}
              {run.requiredFarmerActions && run.requiredFarmerActions.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-text-secondary space-y-0.5">
                  {run.requiredFarmerActions.map((action, idx) => (
                    <li key={idx}>{action}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Evidence Quality & Caveat Summary */}
          <div className="glass rounded-2xl border border-border p-5 space-y-4">
            {run.scoringDisclaimer && (
              <p className="text-xs text-text-secondary border-b border-border/50 pb-3">
                <strong className="text-text-primary">Rules-First Scoring Notice:</strong>{' '}
                {run.scoringDisclaimer}
              </p>
            )}
            {run.topRankExplanation && (
              <p className="text-xs text-primary/90 bg-primary/5 border border-primary/20 rounded-lg px-3 py-2">
                {run.topRankExplanation}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-primary" />
                <h2 className="text-lg font-semibold font-heading text-text-primary">
                  Evidence Quality & Scientific Caveats
                </h2>
              </div>
              <span className="text-xs font-mono px-2.5 py-1 rounded-full border border-border bg-surface text-text-secondary">
                Engine {run.engineVersion} • Status: {run.status}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  ['Soil Evidence', run.evidenceQuality.soil],
                  ['District Climate Normals', run.evidenceQuality.agroClimate],
                  ['5-Day Weather Alert', run.evidenceQuality.shortTermWeather],
                  ['Parcel Crop Rotation', run.evidenceQuality.rotation],
                ] as Array<[string, EvidenceQualityMeta]>
              ).map(([title, meta]) => (
                <div
                  key={title}
                  className="rounded-xl bg-surface/60 border border-border p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-text-primary">{title}</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${formatFreshnessBadge(meta)}`}
                    >
                      {meta.reliabilityTier}
                    </span>
                  </div>
                  <div className="text-xs text-text-secondary">
                    Source: {meta.sourceProvider}
                  </div>
                  <div className="flex justify-between text-[11px] text-text-secondary">
                    <span>Coverage: {meta.depthOrHorizon}</span>
                    <span>Completeness: {meta.completenessPct}%</span>
                  </div>
                  {meta.warnings[0] && (
                    <p className="text-[11px] text-amber-300/90 leading-snug">{meta.warnings[0]}</p>
                  )}
                </div>
              ))}
            </div>

            {run.limitations.length > 0 && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3.5 text-xs text-amber-200 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-amber-400" />
                  Important Methodological Notes
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-amber-200/90">
                  {run.limitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Read-Only AI Explanation Card */}
          {run.explanation && (
            <div className="glass rounded-2xl border border-primary/25 bg-primary/5 p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-primary font-semibold">
                  <Bot className="w-5 h-5" />
                  Read-Only Agronomic Explanation ({run.explanation.language.toUpperCase()})
                </div>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-surface border border-border text-text-secondary">
                  Provider: {run.explanation.provider}
                </span>
              </div>
              <div className="text-sm text-text-primary whitespace-pre-line leading-relaxed">
                {run.explanation.summaryText}
              </div>
              {run.explanation.citations.length > 0 && (
                <div className="pt-2 border-t border-border/50 flex flex-wrap gap-2">
                  {run.explanation.citations.slice(0, 4).map((c, idx) => (
                    <span
                      key={idx}
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-surface/80 border border-border text-text-secondary"
                    >
                      Source: {c.title}
                      {c.publisher ? ` (${c.publisher})` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Ranked Recommendations */}
          <div className="space-y-4">
            <h2 className="text-xl font-bold font-heading text-text-primary">
              Ranked Eligible & Conditional Crops ({run.recommendations.length})
            </h2>

            {run.recommendations.length === 0 ? (
              <div className="glass rounded-2xl border border-border p-8 text-center text-text-secondary">
                No candidate crop met eligibility criteria for {run.season} with the currently available parcel evidence. Check the excluded crops below for specific reasons.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5">
                {run.recommendations.map((candidate) => (
                  <div
                    key={candidate.cropId}
                    className="glass rounded-2xl border border-border p-6 space-y-5 hover:border-primary/40 transition-colors"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="px-2.5 py-0.5 rounded-full bg-primary/20 text-primary text-xs font-bold font-mono">
                            Rank #{candidate.agronomicRank}
                          </span>
                          <h3 className="text-xl font-bold font-heading text-text-primary">
                            {candidate.cropName}
                          </h3>
                          <span
                            className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                              candidate.eligibility === 'eligible'
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {candidate.eligibility}
                          </span>
                        </div>
                        <p className="text-xs text-text-secondary">
                          {candidate.scientificName ? `${candidate.scientificName} • ` : ''}
                          {candidate.cropCategory || 'Crop'}
                          {candidate.durationDays ? ` • ~${candidate.durationDays} days` : ''}
                          {candidate.profileVersion ? ` • Profile ${candidate.profileVersion}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-6">
                        <div className="text-right">
                          <div className="text-xs text-text-secondary">Agronomic Suitability</div>
                          <div className="text-2xl font-bold font-mono text-primary">
                            {candidate.agronomicSuitabilityScore ?? '--'}{' '}
                            <span className="text-xs font-normal text-text-secondary">/ 100</span>
                          </div>
                        </div>
                        <div className="text-right border-l border-border pl-6">
                          <div className="text-xs text-text-secondary">Evidence Completeness</div>
                          <div className="text-lg font-semibold font-mono text-text-primary">
                            {candidate.agronomicCompletenessPct}%
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Pure Agronomic Sub-Scores */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <ScoreBar
                        label={`Soil (${Math.round(run.scoringWeights.soil * 100)}%)`}
                        score={candidate.agronomicFactorScores.soil}
                      />
                      <ScoreBar
                        label={`Climate Normals (${Math.round(run.scoringWeights.agroClimate * 100)}%)`}
                        score={candidate.agronomicFactorScores.agroClimate}
                      />
                      <ScoreBar
                        label={`Season & Rotation (${Math.round(run.scoringWeights.seasonAndRotation * 100)}%)`}
                        score={candidate.agronomicFactorScores.seasonAndRotation}
                      />
                      <ScoreBar
                        label={`Water Feasibility (${Math.round(run.scoringWeights.water * 100)}%)`}
                        score={candidate.agronomicFactorScores.water}
                      />
                    </div>

                    {/* Reasons, Risks & Market Non-Compensatory Panel */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-2">
                      <div className="rounded-xl bg-surface/50 border border-border p-4 space-y-2 lg:col-span-2">
                        <div className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Agronomic Rationale & Rotation ({candidate.rotationAssessment.compatibility})
                        </div>
                        <ul className="text-xs text-text-secondary space-y-1 list-disc pl-4">
                          {candidate.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                        {candidate.risks.length > 0 && (
                          <div className="pt-2 border-t border-border/50 space-y-1">
                            <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Agronomic Risks & Verification Needed
                            </div>
                            <ul className="text-xs text-amber-200/90 space-y-0.5 list-disc pl-4">
                              {candidate.risks.map((risk, i) => (
                                <li key={i}>{risk}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {/* Strictly Separated Market Assessment */}
                      <div className="rounded-xl bg-surface/70 border border-border p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                            <TrendingUp className="w-4 h-4 text-sky-400" />
                            Separate Market View
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20">
                            Non-Compensatory
                          </span>
                        </div>

                        {candidate.marketAssessment.modalPriceInrPerQuintal !== null ? (
                          <div className="space-y-1 text-xs">
                            <div className="text-lg font-bold font-mono text-text-primary">
                              ₹{candidate.marketAssessment.modalPriceInrPerQuintal.toLocaleString()}{' '}
                              <span className="text-[11px] font-normal text-text-secondary">
                                / quintal
                              </span>
                            </div>
                            <div className="text-text-secondary">
                              Range: ₹{candidate.marketAssessment.minPriceInrPerQuintal} – ₹
                              {candidate.marketAssessment.maxPriceInrPerQuintal} •{' '}
                              {candidate.marketAssessment.recordCount} obs
                            </div>
                            {candidate.marketAssessment.shortTermPriceSignal?.available ? (
                              <div className="text-sky-300 font-medium">
                                Short-term {candidate.marketAssessment.shortTermPriceSignal.horizonDays}d spot trend:{' '}
                                {candidate.marketAssessment.shortTermPriceSignal.trendDirection} (R²{' '}
                                {candidate.marketAssessment.shortTermPriceSignal.validationR2})
                              </div>
                            ) : (
                              candidate.marketAssessment.shortTermPriceSignal?.unavailableReason && (
                                <div className="text-[11px] text-text-secondary">
                                  ML spot trend skipped:{' '}
                                  {candidate.marketAssessment.shortTermPriceSignal.unavailableReason}
                                </div>
                              )
                            )}
                          </div>
                        ) : (
                          <div className="text-xs text-text-secondary">
                            No verified regional APMC observations matched.
                          </div>
                        )}
                        <p className="text-[10px] text-text-secondary/80 leading-snug pt-1 border-t border-border/40">
                          {candidate.marketAssessment.disclaimer}
                        </p>
                      </div>
                    </div>

                    {/* Decision Acceptance Feedback */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border/60">
                      <span className="text-xs text-text-secondary">
                        Farmer Decision Log (separate from actual harvest outcome):
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {(['accepted', 'modified', 'deferred', 'rejected'] as DecisionFeedbackStatus[]).map(
                          (action) => {
                            const active = feedbackMap[candidate.cropId] === action;
                            return (
                              <Button
                                key={action}
                                type="button"
                                size="sm"
                                variant={active ? 'default' : 'outline'}
                                disabled={submittingFeedbackId === candidate.cropId}
                                onClick={() => handleFeedback(candidate, action)}
                                className="text-xs capitalize h-8"
                              >
                                {action}
                              </Button>
                            );
                          },
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Excluded / Insufficient Evidence Drawer */}
          {run.ineligibleOrInsufficient.length > 0 && (
            <div className="glass rounded-2xl border border-border overflow-hidden">
              <button
                type="button"
                onClick={() => setShowIneligible((v) => !v)}
                className="w-full p-5 flex items-center justify-between text-left hover:bg-surface/40 transition-colors"
              >
                <div className="flex items-center gap-2 font-semibold text-text-primary">
                  <CloudSun className="w-5 h-5 text-text-secondary" />
                  Excluded or Insufficient Evidence Crops ({run.ineligibleOrInsufficient.length})
                </div>
                {showIneligible ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
              </button>
              {showIneligible && (
                <div className="px-5 pb-5 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-border/60 pt-4">
                  {run.ineligibleOrInsufficient.map((crop) => (
                    <div
                      key={crop.cropId}
                      className="rounded-xl bg-surface/50 border border-border p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-sm text-text-primary">
                          {crop.cropName}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          {crop.eligibility}
                        </span>
                      </div>
                      <ul className="text-xs text-text-secondary list-disc pl-4 space-y-0.5">
                        {[...crop.reasons, ...crop.missingEvidence].slice(0, 3).map((msg, i) => (
                          <li key={i}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Historical Snapshot Runs */}
      {historyWarning && (
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {historyWarning}
        </div>
      )}
      {history.length > 0 && (
        <div className="glass rounded-2xl border border-border p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <History className="w-4 h-4 text-primary" />
            Saved Recommendation Snapshots
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {history.map((item) => (
              <button
                key={item.runId}
                type="button"
                onClick={() => handleLoadHistoryRun(item.runId)}
                className="text-left rounded-xl bg-surface/60 hover:bg-surface border border-border p-3.5 transition-colors space-y-1"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-text-primary">
                  <span>{item.season}</span>
                  <span className="font-mono text-primary">
                    {item.topScore !== null ? `${item.topScore}/100` : item.status}
                  </span>
                </div>
                <div className="text-xs text-text-secondary truncate">
                  Top: {item.topCrop || 'No eligible crop'}
                </div>
                <div className="text-[11px] text-text-secondary/80">
                  {new Date(item.createdAt).toLocaleString()}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </PageTransition>
  );
}
