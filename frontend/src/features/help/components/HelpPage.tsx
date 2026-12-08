import { useNavigate } from 'react-router-dom';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Sprout, Bug, CloudSun, TrendingUp, Bot, Phone, Settings } from 'lucide-react';
import { ROUTES } from '@/config/routes';
import { PageTransition } from '@/components/common/PageTransition';

interface HelpCard {
  id: string;
  title: string;
  desc: string;
  icon: typeof Sprout;
  color: string;
  bg: string;
  route?: string;
  tel?: string;
}

const HELP_RESOURCES: HelpCard[] = [
  {
    id: 'kisan',
    title: 'Kisan Call Center (1551)',
    desc: 'Toll-free agricultural helpline staffed by local extension officers across India.',
    icon: Phone,
    color: 'text-error',
    bg: 'bg-error/10',
    tel: 'tel:1551',
  },
  {
    id: 'rec',
    title: 'Crop Recommendation Workbench',
    desc: 'Learn how parcel coordinates, SoilGrids, Soil Health Cards, and crop rotation generate suitability scores.',
    icon: Sprout,
    color: 'text-primary',
    bg: 'bg-primary/10',
    route: ROUTES.RECOMMENDATIONS,
  },
  {
    id: 'soil-weather',
    title: 'Soil & Weather Intelligence',
    desc: 'Check live OpenWeather parcel conditions, 5-day forecasts, and record Soil Health Card lab readings.',
    icon: CloudSun,
    color: 'text-info',
    bg: 'bg-info/10',
    route: ROUTES.WEATHER,
  },
  {
    id: 'market',
    title: 'Market Prices & Forecast Eligibility',
    desc: 'Verify official APMC prices, unit provenance, arrival quantities, and baseline-validated forecasts.',
    icon: TrendingUp,
    color: 'text-warning',
    bg: 'bg-warning/10',
    route: ROUTES.MARKET,
  },
  {
    id: 'disease',
    title: 'Leaf Disease Screening',
    desc: 'Upload JPEG/PNG/WebP leaf images for 38-class EfficientNet-B4 classification with Grad-CAM overlays.',
    icon: Bug,
    color: 'text-success',
    bg: 'bg-success/10',
    route: ROUTES.DISEASE,
  },
  {
    id: 'ai-privacy',
    title: 'AI Consent & Privacy Controls',
    desc: 'Manage AI assistance consent, personalization toggles, language (English/Kannada), and data export.',
    icon: Settings,
    color: 'text-secondary',
    bg: 'bg-secondary/10',
    route: ROUTES.SETTINGS,
  },
];

export function HelpPage() {
  const navigate = useNavigate();

  const handleClick = (opt: HelpCard) => {
    if (opt.tel) {
      window.open(opt.tel);
      return;
    }
    if (opt.route) {
      navigate(opt.route);
    }
  };

  return (
    <PageTransition className="h-full flex flex-col pb-20 space-y-6">
      <SectionHeader title="Help & Support" subtitle="Guides and direct helpline access for AgriSense." />

      <div className="glass rounded-xl border border-border p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Bot className="w-6 h-6 text-primary shrink-0" />
          <div className="text-xs text-text-secondary">
            Need grounded extension guidance in English or Kannada? Use the AI Assistant button on the bottom-right, or open the{' '}
            <button type="button" onClick={() => navigate(ROUTES.AI)} className="text-primary font-semibold hover:underline">
              AI Decision Center
            </button>.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {HELP_RESOURCES.map((opt) => {
          const Icon = opt.icon;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleClick(opt)}
              className={`glass hover-card rounded-xl p-6 flex flex-col items-center text-center cursor-pointer group ${
                opt.tel ? 'border-error/30 relative overflow-hidden' : ''
              }`}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform ${opt.bg} ${opt.color}`}
              >
                <Icon className="w-8 h-8" />
              </div>
              <h3 className="font-bold text-text-primary text-lg mb-2">{opt.title}</h3>
              <p className="text-sm text-text-secondary">{opt.desc}</p>
            </button>
          );
        })}
      </div>
    </PageTransition>
  );
}
