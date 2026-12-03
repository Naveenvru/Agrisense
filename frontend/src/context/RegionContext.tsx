import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '@/lib/axios';

export interface Region {
  countryId?: string;
  countryName?: string;
  stateId?: string;
  stateName?: string;
  districtId?: string;
  districtName?: string;
  talukId?: string;
  talukName?: string;
  villageId?: string;
  villageName?: string;
  administrativeBoundaryReference?: string;
  geographicResolutionLevel?: string;
  latitude?: number;
  longitude?: number;
  source?: 'explicit' | 'registered-farm' | 'device';
  dataAvailable?: boolean;
}

interface RegionContextValue {
  region: Region | null;
  loading: boolean;
  error: string;
  setExplicitRegion: (selection: Pick<Region, 'stateName' | 'districtName' | 'talukName' | 'villageName'>) => Promise<void>;
  requestDeviceRegion: () => Promise<void>;
  refresh: () => Promise<void>;
}

const STORAGE_KEY = 'agrisense.selectedRegion';
const RegionContext = createContext<RegionContextValue | undefined>(undefined);

function savedSelection(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) as Record<string, string> : {};
  } catch {
    return {};
  }
}

export function RegionProvider({ children }: { children: ReactNode }) {
  const [region, setRegion] = useState<Region | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);

  const resolve = useCallback(async (params: Record<string, string | number> = {}) => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError('');
    try {
      const { data } = await apiClient.get<Region>('/geoboundary/current', { params });
      if (sequence === requestSequence.current) setRegion(data);
    } catch (requestError: any) {
      if (sequence === requestSequence.current) {
        setRegion(null);
        setError(requestError.response?.data?.message || 'A supported analysis region is not available.');
      }
      throw requestError;
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    const selection = savedSelection();
    try {
      const hasExplicit = Boolean(selection.state || selection.district || selection.taluk || selection.village);
      await resolve(hasExplicit ? selection : {});
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY);
        await resolve({});
      } catch {
        setError('Select a supported region or choose “Use my device location” to continue.');
      }
    }
  }, [resolve]);

  useEffect(() => { void refresh(); }, [refresh]);

  const setExplicitRegion = useCallback(async (selection: Pick<Region, 'stateName' | 'districtName' | 'talukName' | 'villageName'>) => {
    const params = {
      state: selection.stateName || '',
      district: selection.districtName || '',
      taluk: selection.talukName || '',
      village: selection.villageName || '',
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
      await resolve(params);
    } catch (err) {
      // If explicit resolution failed, keep current region or registered farm without throwing to callers
      console.warn('Explicit region resolution fallback:', err);
    }
  }, [resolve]);

  const requestDeviceRegion = useCallback(async () => {
    if (!navigator.geolocation) throw new Error('Device location is unavailable.');
    await new Promise<void>((resolvePromise, reject) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => void resolve({ latitude: coords.latitude, longitude: coords.longitude }).then(resolvePromise, reject),
        reject,
        { enableHighAccuracy: false, maximumAge: 300000 },
      );
    });
  }, [resolve]);

  const value = useMemo(() => ({ region, loading, error, setExplicitRegion, requestDeviceRegion, refresh }), [region, loading, error, setExplicitRegion, requestDeviceRegion, refresh]);
  return <RegionContext.Provider value={value}>{children}</RegionContext.Provider>;
}

export function useRegion() {
  const context = useContext(RegionContext);
  if (!context) throw new Error('useRegion must be used within a RegionProvider');
  return context;
}
