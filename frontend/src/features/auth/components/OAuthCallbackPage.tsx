import { useEffect } from 'react';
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

  useEffect(() => {
    const handleOAuthCallback = async () => {
      const params = new URLSearchParams(location.search);
      const token = params.get('token');

      if (token) {
        try {
          // Temporarily set token so apiClient interceptor sends Authorization header
          localStorage.setItem('token', token);
          const response = await apiClient.get('/auth/profile');
          
          login(token, response.data);
          toast.success('Successfully logged in with Google!');
          navigate(ROUTES.DASHBOARD);
        } catch (error) {
          console.error('Failed to authenticate with OAuth token', error);
          localStorage.removeItem('token');
          toast.error('Google authentication failed. Please try again.');
          navigate(ROUTES.LOGIN);
        }
      } else {
        toast.error('Authentication failed. No token received.');
        navigate(ROUTES.LOGIN);
      }
    };

    handleOAuthCallback();
  }, [location, login, navigate]);

  return <BrandedLoader message="Completing secure Google sign-in..." />;
}
