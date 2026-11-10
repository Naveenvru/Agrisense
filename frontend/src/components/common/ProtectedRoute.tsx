import { Navigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { ROUTES } from '@/config/routes';
import { BrandedLoader } from '@/components/common/BrandedLoader';
import { useAnalytics } from '@/hooks/useAnalytics';
import { useEffect } from 'react';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const { trackEvent } = useAnalytics();

  useEffect(() => {
    if (!isLoading) {
      trackEvent('auth_check', { allowed: isAuthenticated, path: window.location.pathname });
    }
  }, [isLoading, isAuthenticated, trackEvent]);

  if (isLoading) {
    return <BrandedLoader message="Restoring your AgriSense session..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to={ROUTES.LOGIN} replace />;
  }

  return <>{children}</>;
}
