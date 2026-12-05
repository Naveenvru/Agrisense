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
  const exchangedRef = useRef(false);

  useEffect(() => {
    if (exchangedRef.current) return;
    exchangedRef.current = true;

    const handleOAuthCallback = async () => {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');

      if (window.location.search) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }

      if (code) {
        try {
          const response = await apiClient.post('/auth/google/exchange', { code });
          login(response.data.accessToken, response.data.user);
          toast.success('Successfully logged in with Google!');
        } catch (error) {
          console.error('Failed to complete Google sign-in', error);
          localStorage.removeItem('token');
          toast.error('Google authentication failed or expired. Please try again.');
          navigate(ROUTES.LOGIN);
        }
      } else {
        toast.error('Authentication failed. No authorization code received.');
        navigate(ROUTES.LOGIN);
      }
    };

    handleOAuthCallback();
  }, [location.search, login, navigate]);

  return <BrandedLoader message="Completing secure Google sign-in..." />;
}
