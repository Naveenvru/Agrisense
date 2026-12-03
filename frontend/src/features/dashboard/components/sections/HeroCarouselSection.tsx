import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Zap, Sparkles, MapPin, Clock, Bot, Leaf, ShieldAlert, TrendingUp, Sprout, ArrowRight } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { dashboardService } from '../../services/dashboard.service';
import { GreetingData, RecommendationData } from '@/types/dashboard/Recommendation';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';

export interface HeroSlide {
  id: string;
  image: string;
  fallbackImage: string;
  badge: string;
  badgeIcon: any;
  titlePrefix: string;
  titleHighlight: string;
  description: string;
  statNumber: string;
  statLabel: string;
  primaryCtaText: string;
  primaryCtaRoute: string;
  secondaryCtaText: string;
  secondaryCtaRoute: string;
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'smart-farming',
    image: '/images/hero/slide-smart-farming.jpg',
    fallbackImage: 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=1920&q=80',
    badge: 'AI-POWERED SMART AGRICULTURE',
    badgeIcon: Sparkles,
    titlePrefix: 'Farming for the future needs',
    titleHighlight: 'smarter decisions.',
    description: 'AgriSense unites field-level telemetry, live APMC market data, and instant agronomic AI to guide your farm from pre-sowing to final harvest dispatch.',
    statNumber: '12,000+',
    statLabel: 'Farmers supported across Indian agricultural regions',
    primaryCtaText: 'Explore AgriSense',
    primaryCtaRoute: ROUTES.FARM,
    secondaryCtaText: 'Talk to AgriBot',
    secondaryCtaRoute: ROUTES.AI,
  },
  {
    id: 'crop-intelligence',
    image: '/images/hero/slide-crop-intelligence.jpg',
    fallbackImage: 'https://images.unsplash.com/photo-1625246333195-78d9c38ad449?auto=format&fit=crop&w=1920&q=80',
    badge: 'PRECISION CROP INTELLIGENCE',
    badgeIcon: Sprout,
    titlePrefix: 'Understand your crops before',
    titleHighlight: 'problems grow.',
    description: 'Track vegetative growth stages, nitrogen-phosphorus soil balance, and automated irrigation milestones calibrated specifically for Indian agro-climatic zones.',
    statNumber: '14 Crops',
    statLabel: 'Calibrated growth models & customized calendars',
    primaryCtaText: 'Explore Crop Intelligence',
    primaryCtaRoute: ROUTES.CALENDAR,
    secondaryCtaText: 'View Land Parcels',
    secondaryCtaRoute: ROUTES.FARM,
  },
  {
    id: 'market-intelligence',
    image: '/images/hero/slide-market-intelligence.jpg',
    fallbackImage: 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?auto=format&fit=crop&w=1920&q=80',
    badge: 'REAL-TIME APMC MANDI PRICES',
    badgeIcon: TrendingUp,
    titlePrefix: 'Know the market.',
    titleHighlight: 'Make better selling decisions.',
    description: 'Access authentic daily modal prices, arrival volumes, and seasonal price forecasts across 115+ mandis to lock in premium harvest returns.',
    statNumber: '3,700+',
    statLabel: 'Authentic mandi arrival records tracked daily',
    primaryCtaText: 'Explore Market Intelligence',
    primaryCtaRoute: ROUTES.MARKET,
    secondaryCtaText: 'Direct Marketplace',
    secondaryCtaRoute: ROUTES.MARKETPLACE,
  },
  {
    id: 'disease-weather',
    image: '/images/hero/slide-disease-weather.jpg',
    fallbackImage: 'https://images.unsplash.com/photo-1592982537447-7440770cbfc9?auto=format&fit=crop&w=1920&q=80',
    badge: 'DISEASE & WEATHER INTELLIGENCE',
    badgeIcon: ShieldAlert,
    titlePrefix: 'Protect every stage of',
    titleHighlight: 'your harvest.',
    description: 'Instant foliar lesion identification with verified ICAR treatment protocols combined with hyper-local rainfall and temperature forecasting for your parcels.',
    statNumber: '98.2%',
    statLabel: 'Diagnostic precision against verified pathogen datasets',
    primaryCtaText: 'Explore Disease Detection',
    primaryCtaRoute: ROUTES.DISEASE,
    secondaryCtaText: 'Weather Advisory',
    secondaryCtaRoute: ROUTES.WEATHER,
  },
];

export function HeroCarouselSection() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [greeting, setGreeting] = useState<GreetingData | null>(null);
  const [recommendation, setRecommendation] = useState<RecommendationData | null>(null);
  const [imgError, setImgError] = useState<Record<number, boolean>>({});

  // Touch swipe support for mobile
  const touchStartX = useRef<number | null>(null);
  const touchEndX = useRef<number | null>(null);

  const nextSlide = useCallback(() => {
    setCurrentSlide((prev) => (prev + 1) % HERO_SLIDES.length);
  }, []);

  const prevSlide = useCallback(() => {
    setCurrentSlide((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  }, []);

  // Keyboard navigation (ArrowLeft & ArrowRight)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') nextSlide();
      if (e.key === 'ArrowLeft') prevSlide();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [nextSlide, prevSlide]);

  // Auto-advance slides every 6 seconds unless paused
  useEffect(() => {
    if (isPaused) return;
    const interval = setInterval(nextSlide, 6000);
    return () => clearInterval(interval);
  }, [isPaused, nextSlide]);

  // Load greeting and intelligence in background
  useEffect(() => {
    let mounted = true;
    Promise.all([
      dashboardService.getGreeting().catch(() => null),
      dashboardService.getRecommendation().catch(() => null),
    ]).then(([greetData, recData]) => {
      if (!mounted) return;
      if (greetData) {
        setGreeting({
          ...greetData,
          userName: user?.name || greetData.userName,
        });
      }
      if (recData) {
        setRecommendation(recData);
      }
    });
    return () => { mounted = false; };
  }, [user]);

  // Touch handlers for mobile swipe
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.targetTouches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndX.current = e.targetTouches[0].clientX;
  };

  const handleTouchEnd = () => {
    if (touchStartX.current === null || touchEndX.current === null) return;
    const diff = touchStartX.current - touchEndX.current;
    if (diff > 50) nextSlide();
    if (diff < -50) prevSlide();
    touchStartX.current = null;
    touchEndX.current = null;
  };

  const slide = HERO_SLIDES[currentSlide];
  const BadgeIcon = slide.badgeIcon;

  return (
    <div className="space-y-6">
      {/* ── Cinematic Full-Width Agricultural Hero Carousel ──────────────────────── */}
      <div
        className="relative w-full rounded-2xl md:rounded-3xl overflow-hidden border border-border/80 shadow-2xl min-h-[480px] md:min-h-[540px] flex items-center justify-center text-center transition-all duration-700 select-none group focus:outline-none"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        tabIndex={0}
        role="region"
        aria-label="Agricultural Intelligence Highlights"
      >
        {/* Distinct background photograph per slide with smooth crossfade and subtle zoom */}
        {HERO_SLIDES.map((item, index) => {
          const bgSrc = imgError[index] ? item.fallbackImage : item.image;
          const isActive = index === currentSlide;
          return (
            <div
              key={item.id}
              className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${
                isActive ? 'opacity-100 z-0' : 'opacity-0 -z-10 pointer-events-none'
              }`}
            >
              <img
                src={bgSrc}
                alt={item.titleHighlight}
                className={`w-full h-full object-cover object-center transform transition-transform duration-1000 ease-out ${
                  isActive ? 'scale-100' : 'scale-105'
                }`}
                onError={() => setImgError((prev) => ({ ...prev, [index]: true }))}
                loading={index === 0 ? 'eager' : 'lazy'}
              />
              {/* Cinematic multi-stop gradient overlay for optimal typography legibility */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/55 to-black/40" />
              <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-transparent to-black/60" />
            </div>
          );
        })}

        {/* Content Overlay */}
        <div className="relative z-10 max-w-4xl mx-auto px-6 py-12 md:py-16 flex flex-col items-center">
          {/* Small Category Badge */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/20 text-xs font-semibold text-white/95 uppercase tracking-wider mb-6 animate-fadeIn shadow-sm">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <BadgeIcon className="w-3.5 h-3.5 text-emerald-400" />
            {slide.badge}
          </div>

          {/* Large Editorial Headline with Serif Cursive Accent */}
          <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold font-heading text-white tracking-tight leading-tight md:leading-[1.15] text-center mb-4 drop-shadow-md">
            <span>{slide.titlePrefix}</span>{' '}
            <span className="block font-serif italic font-normal text-emerald-300 drop-shadow-lg text-4xl sm:text-5xl md:text-6xl lg:text-7xl mt-1.5">
              {slide.titleHighlight}
            </span>
          </h1>

          {/* Capability Description */}
          <p className="max-w-2xl text-sm md:text-base text-gray-200/90 leading-relaxed text-center mb-6 drop-shadow">
            {slide.description}
          </p>

          {/* Supporting Trust & Performance Metric */}
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs md:text-sm text-gray-300 mb-8 bg-black/40 backdrop-blur-md px-5 py-2 rounded-full border border-white/15 shadow-sm">
            <span className="font-bold text-emerald-300">{slide.statNumber}</span>
            <span className="text-gray-400">·</span>
            <span>{slide.statLabel}</span>
          </div>

          {/* Two Functional CTA Buttons */}
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => navigate(slide.primaryCtaRoute)}
              className="inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white font-bold text-sm shadow-lg shadow-emerald-500/30 transition-all duration-200 group"
            >
              <Zap className="w-4 h-4 fill-white" />
              {slide.primaryCtaText}
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>

            <button
              type="button"
              onClick={() => navigate(slide.secondaryCtaRoute)}
              className="inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-black/50 hover:bg-black/70 active:scale-95 backdrop-blur-md border border-white/25 text-white font-semibold text-sm transition-all duration-200 shadow-sm"
            >
              <Bot className="w-4 h-4 text-emerald-400" />
              {slide.secondaryCtaText}
            </button>
          </div>

          {/* Clickable Pagination Indicators & Leaf Icon */}
          <div className="flex items-center justify-center gap-2 mt-8">
            {HERO_SLIDES.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setCurrentSlide(idx)}
                aria-label={`Go to slide ${idx + 1}: ${s.titlePrefix}`}
                className={`transition-all duration-300 rounded-full h-1.5 ${
                  idx === currentSlide
                    ? 'w-8 bg-emerald-400 shadow-sm shadow-emerald-400/50'
                    : 'w-5 bg-white/30 hover:bg-white/60'
                }`}
              />
            ))}
            <Leaf className="w-4 h-4 text-emerald-400 ml-1.5 animate-pulse" />
          </div>
        </div>

        {/* Previous Navigation Arrow */}
        <button
          type="button"
          onClick={prevSlide}
          aria-label="Previous slide"
          className="absolute left-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/40 hover:bg-black/75 border border-white/20 text-white flex items-center justify-center backdrop-blur-sm transition-all opacity-85 hover:opacity-100 hover:scale-110 active:scale-95 shadow-md"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>

        {/* Next Navigation Arrow */}
        <button
          type="button"
          onClick={nextSlide}
          aria-label="Next slide"
          className="absolute right-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/40 hover:bg-black/75 border border-white/20 text-white flex items-center justify-center backdrop-blur-sm transition-all opacity-85 hover:opacity-100 hover:scale-110 active:scale-95 shadow-md"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      </div>

      {/* ── Fixed Right-Edge Vertical Tab ("Talk to AgriBot") ───── */}
      <button
        type="button"
        onClick={() => navigate(ROUTES.AI)}
        aria-label="Open AgriBot AI Assistant"
        className="fixed right-0 top-1/2 -translate-y-1/2 z-40 bg-emerald-500 hover:bg-emerald-400 text-white font-bold py-3.5 px-2 rounded-l-xl shadow-2xl cursor-pointer flex flex-col items-center gap-1 transition-transform hover:-translate-x-1 duration-200"
        style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
      >
        <span className="text-xs uppercase tracking-wider font-semibold">Talk to AgriBot</span>
      </button>

      {/* ── Daily Agricultural Intelligence & Farmer Greeting ─────────── */}
      {recommendation && greeting && (
        <div className="glass rounded-2xl border border-primary/20 p-6 md:p-8 relative overflow-hidden transition-all hover:border-primary/40 shadow-lg">
          <div className="absolute top-0 right-0 w-72 h-72 bg-primary/5 rounded-full blur-3xl pointer-events-none" />
          <div className="flex flex-col lg:flex-row items-start justify-between gap-6 relative z-10">
            <div className="space-y-4 flex-1">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 border border-primary/30 text-xs font-semibold text-primary">
                  <Sparkles className="w-3.5 h-3.5" />
                  Today's Field Intelligence
                </span>
                <span className="text-xs text-text-secondary flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> Analyzed {greeting.lastAnalysisTime}
                </span>
                <span className="text-xs text-text-secondary flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" /> {greeting.location}
                </span>
              </div>

              <div>
                <h2 className="text-2xl font-bold font-heading text-text-primary mb-1">
                  Good day, {greeting.userName}
                </h2>
                <p className="text-sm text-text-secondary">{greeting.weatherSummary}</p>
              </div>

              <div className="rounded-xl bg-surface/60 border border-border/80 p-5 backdrop-blur-sm">
                <h3 className="text-base font-semibold text-text-primary mb-1.5">
                  {recommendation.title}
                </h3>
                <p className="text-sm text-text-secondary leading-relaxed mb-4">
                  {recommendation.description}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    onClick={() => navigate(ROUTES.AI)}
                    className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-bold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {recommendation.primaryActionText || 'Apply Recommendation'}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => navigate(ROUTES.FARM)}
                    className="border-border text-xs"
                  >
                    {recommendation.secondaryActionText || 'View Farm Parcels'}
                  </Button>
                </div>
              </div>
            </div>

            {/* AI Confidence & Expected Impact */}
            <div className="grid grid-cols-2 lg:flex lg:flex-col gap-3 w-full lg:w-48 shrink-0">
              <div className="rounded-xl bg-surface/60 border border-border p-4 text-center backdrop-blur-sm">
                <div className="text-xs text-text-secondary mb-1">AI Confidence</div>
                <div className="text-3xl font-heading font-bold text-primary">{recommendation.confidence}%</div>
              </div>
              <div className="rounded-xl bg-surface/60 border border-border p-4 text-center backdrop-blur-sm">
                <div className="text-xs text-text-secondary mb-1">Expected Profit</div>
                <div className="text-2xl font-heading font-bold text-secondary">{recommendation.expectedProfitImpact}</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
