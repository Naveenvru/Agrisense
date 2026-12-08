import { useState, useRef, useEffect } from 'react';
import { Search, MapPin, Sprout, Cloud, TrendingUp, Sparkles, Command, Bug } from 'lucide-react';
import { apiClient } from '@/lib/axios';
import { ROUTES } from '@/config/routes';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';

interface LiveSearchResult {
  id: string;
  text: string;
  category: string;
  icon: 'MapPin' | 'Sprout' | 'Cloud' | 'TrendingUp' | 'Sparkles' | 'Bug';
  route: string;
}

const STATIC_MODULE_INDEX: LiveSearchResult[] = [
  { id: 'mod-rec', text: 'Crop Recommendation Workbench', category: 'Phase 4 Advisory', icon: 'Sparkles', route: ROUTES.RECOMMENDATIONS },
  { id: 'mod-soil', text: 'Soil & Weather Intelligence', category: 'Phase 5 Telemetry', icon: 'Cloud', route: ROUTES.WEATHER },
  { id: 'mod-market', text: 'APMC Market Prices & Trends', category: 'Phase 6 Market', icon: 'TrendingUp', route: ROUTES.MARKET },
  { id: 'mod-disease', text: 'Disease Image Classification', category: 'Phase 7 Vision', icon: 'Bug', route: ROUTES.DISEASE },
  { id: 'mod-farm', text: 'My Farms & Land Parcels', category: 'Farm Management', icon: 'MapPin', route: ROUTES.FARM },
  { id: 'mod-calendar', text: 'Crop Calendar & Tasks', category: 'Crop Scheduling', icon: 'Sprout', route: ROUTES.CALENDAR },
  { id: 'mod-ai', text: 'AI Decision Center', category: 'Analytics', icon: 'Sparkles', route: ROUTES.AI },
  { id: 'mod-settings', text: 'Settings & Privacy Preferences', category: 'Account', icon: 'Sparkles', route: ROUTES.SETTINGS },
];

export function SearchDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { user } = useAuth();

  const storageKey = user?.id ? `agrisense_recent_searches_${user.id}` : 'agrisense_recent_searches';
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [results, setResults] = useState<LiveSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      setRecentSearches(saved ? JSON.parse(saved) : []);
    } catch {
      setRecentSearches([]);
    }
  }, [storageKey]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      }
      if (event.key === 'Escape') {
        setIsOpen(false);
        inputRef.current?.blur();
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (query.trim().length === 0) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    const timer = setTimeout(async () => {
      const q = query.trim().toLowerCase();
      const matches: LiveSearchResult[] = STATIC_MODULE_INDEX.filter(
        (m) => m.text.toLowerCase().includes(q) || m.category.toLowerCase().includes(q),
      );

      try {
        const [parcelsRes, cropsRes] = await Promise.allSettled([
          apiClient.get('/land-parcels'),
          apiClient.get('/farmer-crops'),
        ]);

        if (parcelsRes.status === 'fulfilled') {
          const parcels = parcelsRes.value.data?.data || [];
          for (const p of parcels) {
            const label = p.parcelName || `Parcel #${p.id}`;
            if (label.toLowerCase().includes(q) || String(p.district || '').toLowerCase().includes(q)) {
              matches.push({
                id: `parcel-${p.id}`,
                text: `${label}${p.district ? ` (${p.district})` : ''}`,
                category: 'Land Parcel',
                icon: 'MapPin',
                route: `${ROUTES.RECOMMENDATIONS}?parcelId=${encodeURIComponent(String(p.id))}`,
              });
            }
          }
        }

        if (cropsRes.status === 'fulfilled') {
          const crops = cropsRes.value.data?.data || [];
          for (const c of crops) {
            const name = c.crop?.cropName || c.cropVariety || '';
            if (name && name.toLowerCase().includes(q)) {
              matches.push({
                id: `crop-${c.id}`,
                text: `${name}${c.parcel?.parcelName ? ` · ${c.parcel.parcelName}` : ''}`,
                category: 'Active Crop Cycle',
                icon: 'Sprout',
                route: ROUTES.FARM,
              });
            }
          }
        }
      } catch {
        // Keep module index matches if network fetch fails
      }

      if (!cancelled) {
        setResults(matches.slice(0, 8));
        setIsSearching(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleSelectResult = (res: LiveSearchResult) => {
    const updatedRecent = [res.text, ...recentSearches.filter((r) => r !== res.text)].slice(0, 5);
    setRecentSearches(updatedRecent);
    try {
      localStorage.setItem(storageKey, JSON.stringify(updatedRecent));
    } catch {
      // Ignore storage quota issues
    }
    setIsOpen(false);
    navigate(res.route);
  };

  const getIcon = (type: LiveSearchResult['icon']) => {
    switch (type) {
      case 'MapPin':
        return MapPin;
      case 'Sprout':
        return Sprout;
      case 'Cloud':
        return Cloud;
      case 'TrendingUp':
        return TrendingUp;
      case 'Bug':
        return Bug;
      case 'Sparkles':
        return Sparkles;
      default:
        return Search;
    }
  };

  return (
    <div className="relative w-full max-w-md" ref={searchRef}>
      <div className="relative group">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-text-secondary group-focus-within:text-primary transition-colors z-10" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="Search parcels, crops, weather, market, or tools..."
          className="w-full bg-background border border-border rounded-xl pl-10 pr-12 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/50 transition-all relative z-10"
        />
        <div className="absolute right-3 top-2.5 flex items-center gap-1 z-10">
          <kbd className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] font-mono text-text-secondary">
            <Command className="w-3 h-3" /> K
          </kbd>
        </div>
      </div>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-background/20 backdrop-blur-sm sm:hidden" onClick={() => setIsOpen(false)} />
          <div className="absolute top-full left-0 right-0 mt-2 bg-background/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-200 overflow-hidden">
            {query.trim().length === 0 ? (
              <div className="p-4 space-y-3">
                {recentSearches.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-text-secondary mb-2 px-2">Recent Searches</h4>
                    <div className="flex flex-wrap gap-2">
                      {recentSearches.map((rs, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setQuery(rs)}
                          className="px-3 py-1 bg-surface rounded-full text-xs font-medium text-text-secondary border border-border/50 hover:border-primary/50"
                        >
                          {rs}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-text-secondary mb-2 px-2">Quick Navigation</h4>
                  <div className="space-y-1">
                    {STATIC_MODULE_INDEX.slice(0, 4).map((item) => {
                      const Icon = getIcon(item.icon);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectResult(item)}
                          className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-surface/60 transition-colors text-left"
                        >
                          <Icon className="w-4 h-4 text-primary shrink-0" />
                          <span className="text-xs font-medium text-text-primary">{item.text}</span>
                          <span className="ml-auto text-[10px] text-text-secondary">{item.category}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-2 max-h-80 overflow-y-auto">
                {isSearching ? (
                  <p className="p-4 text-xs text-text-secondary text-center">Searching registered parcels and modules…</p>
                ) : results.length > 0 ? (
                  results.map((res) => {
                    const Icon = getIcon(res.icon);
                    return (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => handleSelectResult(res)}
                        className="w-full flex items-center justify-between gap-3 p-3 rounded-xl hover:bg-surface/70 transition-colors text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-text-primary truncate">{res.text}</p>
                            <p className="text-xs text-text-secondary">{res.category}</p>
                          </div>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <p className="p-4 text-xs text-text-secondary text-center">No matching parcels, crops, or modules found.</p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
