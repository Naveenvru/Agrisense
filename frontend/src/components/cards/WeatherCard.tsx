import { Card, CardContent } from '@/components/ui/card';
import { WeatherData } from '@/types/dashboard/Weather';
import { CloudRain, Wind, Droplets, Gauge, AlertTriangle, CloudSun } from 'lucide-react';
import { formatPressureHpa, formatRainfallMm, formatTemperature, formatWindSpeedKmh } from '@/features/settings/services/account-preferences';

interface WeatherCardProps {
  weather: WeatherData;
}

export function WeatherCard({ weather }: WeatherCardProps) {
  return (
    <Card className="glass hover-card h-full relative overflow-hidden group border-border/80">
      {/* Visual Atmospheric Sky Backdrop */}
      <div className="absolute inset-0 z-0">
        <img
          src="/images/dashboard/weather-sky.jpg"
          alt="Farmland weather"
          className="w-full h-full object-cover object-top opacity-30 group-hover:scale-105 transition-transform duration-700 ease-out"
          loading="lazy"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/90 to-background/70" />
      </div>

      <CardContent className="p-6 relative z-10 flex flex-col justify-between h-full space-y-5">
        <div className="flex justify-between items-start">
          <div>
            <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider inline-flex items-center gap-1.5 mb-1.5">
              <CloudSun className="w-3.5 h-3.5" /> Field Atmosphere
            </span>
            <div className="flex items-baseline gap-3">
              <span className="text-4xl font-heading font-bold text-text-primary">
                {formatTemperature(weather.temperature)}
              </span>
              <span className="text-base font-medium text-text-secondary">
                {weather.condition}
              </span>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs text-text-secondary block">Precipitation</span>
            <span className="text-sm font-semibold text-text-primary">
              {formatRainfallMm(weather.rainfallMm)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex items-center gap-2.5 bg-surface/50 backdrop-blur-sm p-3 rounded-xl border border-border/60">
            <Droplets className="w-4 h-4 text-cyan-400 shrink-0" />
            <div>
              <div className="text-xs text-text-secondary">Humidity</div>
              <div className="text-sm font-bold text-text-primary">{weather.humidity}%</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 bg-surface/50 backdrop-blur-sm p-3 rounded-xl border border-border/60">
            <Wind className="w-4 h-4 text-teal-400 shrink-0" />
            <div>
              <div className="text-xs text-text-secondary">Wind</div>
              <div className="text-sm font-bold text-text-primary">{formatWindSpeedKmh(weather.windSpeed)}</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 bg-surface/50 backdrop-blur-sm p-3 rounded-xl border border-border/60">
            <CloudRain className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <div className="text-xs text-text-secondary">Rainfall</div>
              <div className="text-sm font-bold text-text-primary">{formatRainfallMm(weather.rainfallMm)}</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 bg-surface/50 backdrop-blur-sm p-3 rounded-xl border border-border/60">
            <Gauge className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <div className="text-xs text-text-secondary">Pressure</div>
              <div className="text-sm font-bold text-text-primary">{formatPressureHpa(weather.pressureHpa)}</div>
            </div>
          </div>
        </div>

        <div className={`p-3.5 rounded-xl border text-xs leading-relaxed ${weather.isAlert ? 'bg-error/10 border-error/30 text-error' : 'bg-surface/60 backdrop-blur-sm border-border text-text-secondary'}`}>
          <div className="flex items-start gap-2">
            {weather.isAlert && <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-error" />}
            <div>
              <span className="font-semibold text-text-primary block mb-0.5">
                {weather.isAlert ? 'Active Weather Advisory' : 'Field Advisory'}
              </span>
              <span>{weather.impactSummary || 'Optimal humidity and temperature for active foliar development.'}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
