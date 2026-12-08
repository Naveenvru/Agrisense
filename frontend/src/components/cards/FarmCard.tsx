import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FarmData } from '@/types/dashboard/Farm';
import { getAccountPreferencesFromStorage } from '@/features/settings/services/account-preferences';
import { Leaf, Droplets, Calendar, ChevronRight, MapPin } from 'lucide-react';

interface FarmCardProps {
  farm: FarmData;
  onViewDetails: (farmId: string) => void;
}

export function FarmCard({ farm, onViewDetails }: FarmCardProps) {
  const getStatusColor = (status: FarmData['status']) => {
    switch (status) {
      case 'Healthy': return 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';
      case 'Attention Required': return 'bg-amber-500/20 text-amber-400 border-amber-500/40';
      case 'Critical': return 'bg-rose-500/20 text-rose-400 border-rose-500/40';
      default: return 'bg-surface text-text-secondary';
    }
  };

  const isImperial = getAccountPreferencesFromStorage().units === 'imperial';
  const displayedArea = isImperial ? farm.area * 2.47105 : farm.area;
  const areaUnitLabel = isImperial ? 'ac' : 'ha';

  return (
    <Card className="glass hover-card hover:border-primary/40 transition-all duration-300 group overflow-hidden flex flex-col justify-between">
      {/* Visual Farm Aerial Header */}
      <div className="relative h-32 w-full overflow-hidden bg-surface">
        <img
          src="/images/dashboard/farm-aerial.jpg"
          alt={farm.name}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
          loading="lazy"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-black/30" />
        
        {/* Top Badges */}
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md text-xs font-semibold text-white/95 border border-white/15">
            <MapPin className="w-3 h-3 text-emerald-400" />
            {displayedArea.toFixed(1)} {areaUnitLabel}
          </span>
          <Badge variant="outline" className={`${getStatusColor(farm.status)} backdrop-blur-md font-semibold text-xs`}>
            {farm.status}
          </Badge>
        </div>

        {/* Title over bottom of image */}
        <div className="absolute bottom-2 left-4 right-4">
          <h3 className="text-lg font-heading font-bold text-white drop-shadow truncate">{farm.name}</h3>
          <p className="text-xs text-gray-300 drop-shadow truncate">{farm.location || 'Location not recorded'}</p>
        </div>
      </div>

      <CardContent className="p-5 flex-1 flex flex-col justify-between space-y-4">
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg bg-surface/50 border border-border/60 p-2.5">
            <span className="text-text-secondary flex items-center gap-1.5 mb-1">
              <Leaf className="w-3.5 h-3.5 text-primary" /> Active Crop
            </span>
            <span className="font-semibold text-text-primary text-sm">{farm.crop}</span>
          </div>

          <div className="rounded-lg bg-surface/50 border border-border/60 p-2.5">
            <span className="text-text-secondary flex items-center gap-1.5 mb-1">
              <Droplets className="w-3.5 h-3.5 text-secondary" /> Stage
            </span>
            <span className="font-semibold text-text-primary text-sm truncate block">{farm.growthStage}</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between items-center text-xs">
            <span className="text-text-secondary flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-warning" /> Harvest In:
            </span>
            <span className="font-semibold text-text-primary">
              {farm.harvestCountdownDays == null ? 'Not scheduled' : `${farm.harvestCountdownDays} days`}
            </span>
          </div>

          <div className="flex justify-between items-center text-xs pt-1">
            <span className="text-text-secondary">Health Index</span>
            <span className="font-bold text-emerald-400">{farm.healthScore == null ? 'Not assessed' : `${farm.healthScore}/100`}</span>
          </div>
          {farm.healthScore != null && (
            <div className="w-full bg-surface rounded-full h-1.5 overflow-hidden">
              <div
                className={`h-1.5 rounded-full transition-all duration-500 ${
                  farm.healthScore > 80 ? 'bg-emerald-400' : farm.healthScore > 50 ? 'bg-amber-400' : 'bg-rose-400'
                }`}
                style={{ width: `${farm.healthScore}%` }}
              />
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => onViewDetails(farm.id)}
          className="w-full mt-2 text-xs font-semibold group-hover:bg-primary group-hover:text-primary-foreground group-hover:border-primary transition-all duration-200"
        >
          View Field Details <ChevronRight className="w-3.5 h-3.5 ml-1" />
        </Button>
      </CardContent>
    </Card>
  );
}
