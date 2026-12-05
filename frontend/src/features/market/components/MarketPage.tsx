import { FormEvent, useEffect, useState } from 'react';
import { useRegion } from '@/context/RegionContext';
import { PageHeader } from '@/components/common/PageHeader';
import { MarketArrivalRecord, MarketPriceRecord, MarketQuery, MarketService, MarketTrendRecord } from '../services/MarketService';
import { Search, RefreshCw } from 'lucide-react';
import { PageTransition } from '@/components/common/PageTransition';

const dateString = (date: Date) => date.toISOString().slice(0, 10);

export function MarketPage() {
  const today = new Date();
  const ninetyDaysAgo = new Date(today);
  ninetyDaysAgo.setDate(today.getDate() - 90);
  const [form, setForm] = useState<MarketQuery>({
    commodity: '',
    startDate: dateString(ninetyDaysAgo), endDate: dateString(today), limit: 200,
  });
  const [records, setRecords] = useState<MarketPriceRecord[]>([]);
  const [trends, setTrends] = useState<MarketTrendRecord[]>([]);
  const [arrivals, setArrivals] = useState<MarketArrivalRecord[]>([]);
  const [trendError, setTrendError] = useState('');
  const [arrivalError, setArrivalError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const { region, loading: regionLoading, error: regionError, setExplicitRegion } = useRegion();

  const fetchPrices = async (queryPayload: MarketQuery) => {
    setLoading(true);
    setError('');
    setSearched(true);
    try {
      const result = await MarketService.getPrices(queryPayload);
      setRecords(result);
      setTrends([]);
      setArrivals([]);
      setTrendError('');
      setArrivalError('');
      if (queryPayload.commodity?.trim() && queryPayload.market?.trim()) {
        try {
          const selection = {
            commodity: queryPayload.commodity.trim(),
            market: queryPayload.market.trim(),
            district: queryPayload.district?.trim(),
            state: queryPayload.state?.trim(),
            limit: 10,
          };
          const [trendRecords, arrivalRecords] = await Promise.all([
            MarketService.getTrends(selection),
            MarketService.getArrivals(selection),
          ]);
          setTrends(trendRecords);
          setArrivals(arrivalRecords);
        } catch (trendRequestError: any) {
          const message = trendRequestError.response?.data?.message || 'Related market intelligence is temporarily unavailable.';
          setTrendError(message);
          setArrivalError(message);
        }
      }
    } catch (err: any) {
      setRecords([]);
      setTrends([]);
      setArrivals([]);
      setError(err.response?.data?.message || 'Market records could not be loaded. Check the connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (region) {
      const updated = { ...form, state: region.stateName || '', district: region.districtName || '' };
      setForm(updated);
      fetchPrices(updated);
    } else if (!regionLoading) {
      fetchPrices(form);
    }
  }, [region, regionLoading]);

  const runQuery = async (event?: FormEvent) => {
    event?.preventDefault();
    if (form.state || form.district) {
      void setExplicitRegion({ stateName: form.state, districtName: form.district });
    }
    fetchPrices(form);
  };

  const setField = (key: keyof MarketQuery, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return <PageTransition className="space-y-6 pb-16">
    <PageHeader title="Market Intelligence" description="Browse recorded market prices by commodity, market and region. Results show source observations only; no forecast is displayed without a validated model." />
    <form onSubmit={runQuery} className="glass rounded-xl border border-border p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <label className="text-xs text-text-secondary">Commodity
        <input value={form.commodity || ''} onChange={(e) => setField('commodity', e.target.value)} placeholder="All commodities or e.g. Tomato" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-secondary">District
        <input value={form.district || ''} onChange={(e) => setField('district', e.target.value)} placeholder="Select district" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-secondary">State
        <input value={form.state || ''} onChange={(e) => setField('state', e.target.value)} placeholder="Select state" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-secondary">Market / APMC (optional)
        <input value={form.market || ''} onChange={(e) => setField('market', e.target.value)} placeholder="Market name" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-secondary">From
        <input type="date" value={form.startDate || ''} onChange={(e) => setField('startDate', e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-secondary">To
        <input type="date" value={form.endDate || ''} onChange={(e) => setField('endDate', e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary" />
      </label>
      <div className="lg:col-span-2 flex items-end">
        <button type="submit" disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60">
          {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          {loading ? 'Loading observations…' : 'Search recorded prices'}
        </button>
      </div>
    </form>

    {(error || regionError) && <div role="alert" className="rounded-xl border border-error/30 bg-error/5 p-4 text-sm text-error">{error || regionError}</div>}
    {regionLoading && <div className="rounded-xl border border-border p-4 text-sm text-text-secondary">Resolving analysis region…</div>}
    {searched && !loading && !error && records.length === 0 && <div className="glass rounded-xl border border-border p-8 text-center">
      <h2 className="font-bold text-text-primary">No recorded prices found</h2>
      <p className="mt-2 text-sm text-text-secondary">Try a wider date range or another market. No substitute prices are shown when records are missing.</p>
    </div>}
    {searched && !loading && !error && <section className="glass rounded-xl border border-border p-5">
      <h2 className="font-bold text-text-primary">Historical price trends</h2>
      {trendError ? <p role="status" className="mt-2 text-sm text-text-secondary">{trendError}</p>
        : !form.commodity?.trim() || !form.market?.trim()
          ? <p className="mt-2 text-sm text-text-secondary">Select a commodity and market to view calculated trends.</p>
          : trends.length === 0
            ? <p className="mt-2 text-sm text-text-secondary">No trend is available yet. Trends require sufficient verified observations for this exact commodity, market, unit, variety and grade.</p>
            : <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              {trends.map((trend) => <li key={trend._id} className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold capitalize text-text-primary">{trend.period} · {trend.trend}</span>
                  <span className="text-xs text-text-secondary">{trend.observationCount} observations</span>
                </div>
                <p className="mt-2 text-sm text-text-primary">Average {Number(trend.avgPrice).toLocaleString('en-IN')} / {trend.unit}</p>
                <p className="text-xs text-text-secondary">
                  {[trend.variety, trend.grade, trend.district, trend.state].filter(Boolean).join(' · ')}
                </p>
                <p className="text-xs text-text-secondary">
                  {trend.priceChangePct == null ? 'Change unavailable' : `${Number(trend.priceChangePct).toFixed(2)}% vs previous period`}
                  {' · '}{trend.source || 'Source unspecified'}
                </p>
                {trend.computedAt && <p className="mt-1 text-[11px] text-text-secondary">Calculated {new Date(trend.computedAt).toLocaleString()}</p>}
              </li>)}
            </ul>}
    </section>}
    {searched && !loading && !error && <section className="glass rounded-xl border border-border p-5">
      <h2 className="font-bold text-text-primary">Market arrivals</h2>
      {arrivalError ? <p role="status" className="mt-2 text-sm text-text-secondary">{arrivalError}</p>
        : !form.commodity?.trim() || !form.market?.trim()
          ? <p className="mt-2 text-sm text-text-secondary">Select a commodity and market to check provider-supplied arrivals.</p>
          : arrivals.length === 0
            ? <p className="mt-2 text-sm text-text-secondary">Arrival quantities are unavailable for this selection. Zero arrivals are not inferred from missing records.</p>
            : <ul className="mt-3 space-y-2">
              {arrivals.map((arrival) => <li key={arrival._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <span className="text-text-primary">{new Date(arrival.date).toLocaleDateString()}</span>
                <span className="text-text-primary">{arrival.arrivalAvailable ? `${Number(arrival.arrivalQty).toLocaleString('en-IN')} ${arrival.unit}` : 'Unavailable'}</span>
                <span className="text-xs text-text-secondary">{[arrival.district, arrival.state].filter(Boolean).join(', ')}</span>
                <span className="text-xs text-text-secondary">{arrival.source} · {arrival.isVerified ? 'Verified' : 'Unverified'}</span>
              </li>)}
            </ul>}
    </section>}
    {records.length > 0 && <section className="glass overflow-hidden rounded-xl border border-border">
      <div className="border-b border-border p-4">
        <h2 className="font-bold text-text-primary">Recorded observations</h2>
        <p className="mt-1 text-xs text-text-secondary">{records.length} records · values are market observations, not forecasts. Search location applies to this query only.</p>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="bg-surface/70 text-xs text-text-secondary"><tr>
          {['Date', 'Commodity', 'Market', 'District / State', 'Min', 'Modal', 'Max', 'Source', 'Freshness', 'Verification', 'Data quality', 'Retrieved'].map((head) => <th key={head} className="whitespace-nowrap px-4 py-3 font-semibold">{head}</th>)}
        </tr></thead>
        <tbody>{records.map((record) => <tr key={record._id} className="border-t border-border/70 text-text-primary">
          <td className="whitespace-nowrap px-4 py-3">{new Date(record.date).toLocaleDateString()}</td>
          <td className="px-4 py-3">{record.commodity}</td><td className="px-4 py-3">{record.market}</td>
          <td className="whitespace-nowrap px-4 py-3">{[record.district, record.state].filter(Boolean).join(', ')}</td>
          {[record.minPrice, record.modalPrice, record.maxPrice].map((price, i) => <td key={i} className="whitespace-nowrap px-4 py-3">₹{Number(price).toLocaleString('en-IN')} / {record.unit}</td>)}
          <td className="px-4 py-3">{record.source || 'Unspecified'}</td>
          <td className="whitespace-nowrap px-4 py-3">{record.freshnessStatus || 'Unknown'}</td>
          <td className="whitespace-nowrap px-4 py-3">{record.isVerified ? 'Verified' : 'Unverified'}</td>
          <td className="whitespace-nowrap px-4 py-3">{record.isOutlier ? 'Flagged for review' : record.qualityScore == null ? 'Unscored' : `${record.qualityScore}/100`}</td>
          <td className="whitespace-nowrap px-4 py-3">{record.retrievedAt ? new Date(record.retrievedAt).toLocaleString() : 'Not recorded'}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </PageTransition>;
}
