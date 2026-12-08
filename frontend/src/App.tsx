import { BrowserRouter as Router, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { Suspense } from 'react';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/context/AuthContext';
import { RegionProvider } from '@/context/RegionContext';
import { ProtectedRoute } from '@/components/common/ProtectedRoute';
import { ApplicationShell } from '@/layouts/ApplicationShell';
import { ROUTES } from '@/config/routes';
import { ModalProvider } from '@/components/providers/ModalProvider';
import { BrandedLoader } from '@/components/common/BrandedLoader';

// Pages
import { LoginPage } from '@/features/auth/components/LoginPage';
import { SignupPage } from '@/features/auth/components/SignupPage';
import { OAuthCallbackPage } from '@/features/auth/components/OAuthCallbackPage';
import { DashboardPage } from '@/features/dashboard/components/DashboardPage';
import { FarmPage } from '@/features/farm/components/FarmPage';
import { CropRecommendationPage } from '@/features/recommendations/components/CropRecommendationPage';
import { WeatherPage } from '@/features/weather/components/WeatherPage';
import { MarketPage } from '@/features/market/components/MarketPage';
import { MarketplacePage } from '@/features/marketplace/components/MarketplacePage';
import { CalendarPage } from '@/features/calendar/components/CalendarPage';
import { AiPage } from '@/features/ai/components/AiPage';
import { DiseasePage } from '@/features/disease/components/DiseasePage';
import { ReportsPage } from '@/features/reports/components/ReportsPage';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { ProfilePage } from '@/features/profile/components/ProfilePage';
import { NotificationsPage } from '@/features/notifications/components/NotificationsPage';
import { HelpPage } from '@/features/help/components/HelpPage';
import { DocumentsPage } from '@/features/documents/components/DocumentsPage';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <AuthProvider>
          <ModalProvider>
            <Suspense fallback={<BrandedLoader />}>
            <Routes>
            {/* Public Routes */}
            <Route path={ROUTES.LOGIN} element={<LoginPage />} />
            <Route path={ROUTES.SIGNUP} element={<SignupPage />} />
            <Route path={ROUTES.OAUTH_CALLBACK} element={<OAuthCallbackPage />} />

            {/* Protected Routes wrapped in Application Shell */}
            <Route element={<ProtectedRoute><RegionProvider><ApplicationShell><Outlet /></ApplicationShell></RegionProvider></ProtectedRoute>}>
              <Route path={ROUTES.HOME} element={<Navigate to={ROUTES.DASHBOARD} replace />} />
              <Route path={ROUTES.DASHBOARD} element={<DashboardPage />} />
              <Route path={ROUTES.FARM} element={<FarmPage />} />
              <Route path={ROUTES.WEATHER} element={<WeatherPage />} />
              <Route path={ROUTES.MARKET} element={<MarketPage />} />
              <Route path={ROUTES.MARKETPLACE} element={<MarketplacePage />} />
              <Route path={ROUTES.CALENDAR} element={<CalendarPage />} />
              <Route path={ROUTES.RECOMMENDATIONS} element={<CropRecommendationPage />} />
              <Route path={ROUTES.AI} element={<AiPage />} />
              <Route path={ROUTES.DISEASE} element={<DiseasePage />} />
              <Route path={ROUTES.REPORTS} element={<ReportsPage />} />
              <Route path={ROUTES.DOCUMENTS} element={<DocumentsPage />} />
              <Route path={ROUTES.SETTINGS} element={<SettingsPage />} />
              <Route path={ROUTES.PROFILE} element={<ProfilePage />} />
              <Route path={ROUTES.NOTIFICATIONS} element={<NotificationsPage />} />
              <Route path={ROUTES.HELP} element={<HelpPage />} />
            </Route>
            
            <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
          </Routes>
          </Suspense>
          <Toaster richColors position="top-right" />
          </ModalProvider>
        </AuthProvider>
      </Router>
    </QueryClientProvider>
  );
}

export default App;
