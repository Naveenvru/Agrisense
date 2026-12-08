import axios from 'axios';

// Keep the local backend shortcut development-only. A production build without
// VITE_API_URL uses same-origin requests (for example, behind a reverse proxy).
const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const pointsToLocalBackend = /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/i.test(configuredApiUrl || '');
const productionApiUrl = import.meta.env.PROD && pointsToLocalBackend ? '' : configuredApiUrl;
export const API_URL = productionApiUrl || (import.meta.env.DEV ? 'http://localhost:5000' : '');

export const apiClient = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add a request interceptor
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Add a response interceptor
apiClient.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new Event('agrisense:session-expired'));
      }
    }
    return Promise.reject(error);
  }
);
