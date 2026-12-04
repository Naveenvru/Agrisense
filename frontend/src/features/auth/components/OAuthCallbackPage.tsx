import { useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { ROUTES } from '@/config/routes';
import { apiClient } from '@/lib/axios';
import { BrandedLoader } from '@/components/common/BrandedLoader';
import { toast } from 'sonner';

export function OAuthCallbackPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const exchangeStarted = useRef(false);

  useEffect(() => {
    if (exchangeStarted.current) return;
    exchangeStarted.current = true;

    const handleOAuthCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      // Remove the one-time code from browser history before exchanging it.
      window.history.replaceState({}, document.title, window.location.pathname);

      if (code) {
        try {
          const response = await apiClient.post('/auth/google/exchange', { code });
          login(response.data.accessToken, response.data.user);
          toast.success('Successfully logged in with Google!');
          navigate(ROUTES.DASHBOARD);
        } catch (error) {
          console.error('Failed to authenticate with Google OAuth code', error);
          toast.error('Google authentication failed. Please try again.');
          navigate(ROUTES.LOGIN);
        }
      } else {
        toast.error('Authentication failed. No sign-in code received.');
        navigate(ROUTES.LOGIN);
      }
    };

    handleOAuthCallback();
  }, [location, login, navigate]);

  return <BrandedLoader message="Completing secure Google sign-in..." />;
}
