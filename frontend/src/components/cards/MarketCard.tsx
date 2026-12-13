import { Card } from '@/components/ui/card';
import { MarketData } from '@/types/dashboard/Market';
import { formatCurrency } from '@/lib/utils';
import { Store } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '@/config/routes';

interface MarketCardProps {
  marketItems: MarketData[];
}

export function MarketCard({ marketItems }: MarketCardProps) {
  const navigate = useNavigate();

  return (
    <Card className="glass hover-card h-full overflow-hidden flex flex-col justify-between border-border/80 group">
      <div>
        {/* Visual Produce Banner Header */}
        <div className="relative h-24 w-full overflow-hidden bg-surface">
          <img
            src="/images/dashboard/market-mandi.jpg"
            alt="Mandi harvest produce"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/60 to-black/40" />
          
          <div className="absolute inset-0 p-4 flex items-end justify-between">
            <div>
              <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider inline-flex items-center gap-1.5 drop-shadow">
                <Store className="w-3.5 h-3.5" /> Mandi Intelligence
              </span>
              <h3 className="text-base font-heading font-bold text-white drop-shadow">
                Recorded Market Prices
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigate(ROUTES.MARKET)}
              className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 transition-colors bg-black/40 backdrop-blur-md px-3 py-1 rounded-full border border-white/20"
            >
              All Mandis →
            </button>
          </div>
        </div>

        {/* Commodity Rows */}
        <div className="divide-y divide-border/60">
          {marketItems.slice(0, 4).map((item, idx) => (
            <div
              key={idx}
              className="p-3.5 px-5 flex items-center justify-between hover:bg-surface/40 transition-colors"
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-sm text-text-primary flex flex-wrap items-center gap-1.5">
                  <span>{item.commodity}</span>
                  <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${item.isVerified ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'}`}>
                    {item.isVerified ? 'Verified' : 'Unverified'}
                  </span>
                  {item.dataTier && (
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${item.dataTier === 'live' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : item.dataTier === 'cached' ? 'bg-sky-500/15 text-sky-300 border-sky-500/30' : 'bg-slate-500/15 text-slate-300 border-slate-500/30'}`}>
                      {item.dataTier}
                    </span>
                  )}
                  {item.matchesRegisteredCrop && (
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border bg-primary/15 text-primary border-primary/30">
                      My Crop
                    </span>
                  )}
                </div>
                <div className="text-xs text-text-secondary truncate max-w-[240px]">
                  {item.market} · {item.district}{item.matchScope === 'nearby' ? ' (Nearby)' : item.matchScope === 'state' ? ' (State)' : ''}
                </div>
              </div>

              <div className="text-right">
                <div className="font-heading font-bold text-sm text-text-primary">
                  {formatCurrency(item.currentPrice)}
                </div>
                <div className="text-[11px] text-text-secondary">
                  per {item.unit} · {new Date(item.date).toLocaleDateString()}
                </div>
                <div className="text-[10px] text-text-secondary">
                  {item.source} · {item.freshnessStatus || 'unknown'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="p-3 px-5 border-t border-border/60 bg-surface/30 flex items-center justify-between text-xs text-text-secondary">
        <span>Source and verification shown per record</span>
        <button
          type="button"
          onClick={() => navigate(ROUTES.MARKETPLACE)}
          className="text-primary hover:underline font-semibold"
        >
          Sell in Marketplace
        </button>
      </div>
    </Card>
  );
}
