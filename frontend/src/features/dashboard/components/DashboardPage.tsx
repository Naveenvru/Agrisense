import { DASHBOARD_CONFIG, DASHBOARD_SECTION_ORDER } from '@/config/dashboard';
import { HeroCarouselSection } from './sections/HeroCarouselSection';
import { QuickStatsSection } from './sections/QuickStatsSection';
import { FarmOverviewSection } from './sections/FarmOverviewSection';
import { QuickDiseaseScanSection } from './sections/QuickDiseaseScanSection';
import { WeatherSection } from './sections/WeatherSection';
import { MarketSection } from './sections/MarketSection';
import { CalendarSection } from './sections/CalendarSection';
import { ActivitySection } from './sections/ActivitySection';
import { PageTransition } from '@/components/common/PageTransition';

export function DashboardPage() {
  const renderSection = (sectionName: string) => {
    switch (sectionName) {
      case 'hero':
        return DASHBOARD_CONFIG.showHeroRecommendation ? <HeroCarouselSection key={sectionName} /> : null;
      case 'quickStats':
        return DASHBOARD_CONFIG.showQuickStats ? <QuickStatsSection key={sectionName} /> : null;
      case 'farmOverview':
        return DASHBOARD_CONFIG.showFarmOverview ? <FarmOverviewSection key={sectionName} /> : null;
      case 'diseaseScan':
        return DASHBOARD_CONFIG.showDiseaseScan ? <QuickDiseaseScanSection key={sectionName} /> : null;
      case 'weatherAndMarket':
        if (!DASHBOARD_CONFIG.showWeather && !DASHBOARD_CONFIG.showMarket) return null;
        return (
          <div key={sectionName} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {DASHBOARD_CONFIG.showWeather && <WeatherSection />}
            {DASHBOARD_CONFIG.showMarket && <MarketSection />}
          </div>
        );
      case 'calendarAndActivity':
        if (!DASHBOARD_CONFIG.showCalendar && !DASHBOARD_CONFIG.showActivity) return null;
        return (
          <div key={sectionName} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {DASHBOARD_CONFIG.showCalendar && <CalendarSection />}
            {DASHBOARD_CONFIG.showActivity && <ActivitySection />}
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <PageTransition className="space-y-8 pb-12">
      {DASHBOARD_SECTION_ORDER.map(renderSection)}
    </PageTransition>
  );
}
