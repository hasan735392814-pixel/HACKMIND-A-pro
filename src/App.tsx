import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { DashboardLayout } from './layouts/DashboardLayout';
import { LandingPage } from './pages/LandingPage';
import { RoleGuard } from './components/auth/RoleGuard';
import { AppBackNavigationManager } from './components/navigation/AppBackNavigationManager';
import { ErrorBoundary } from './components/common/ErrorBoundary';

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const OverviewDashboard = lazy(() =>
  import('./pages/OverviewDashboard').then((m) => ({ default: m.OverviewDashboard }))
);
const DiscoveryPage = lazy(() =>
  import('./pages/DiscoveryPage').then((m) => ({ default: m.DiscoveryPage }))
);
const OrganizerStudioPage = lazy(() =>
  import('./pages/OrganizerStudioPage').then((m) => ({ default: m.OrganizerStudioPage }))
);
const BuilderWorkspacePage = lazy(() =>
  import('./pages/BuilderWorkspacePage').then((m) => ({ default: m.BuilderWorkspacePage }))
);
const TeamsMatchingPage = lazy(() =>
  import('./pages/TeamsMatchingPage').then((m) => ({ default: m.TeamsMatchingPage }))
);
const AIMentorPage = lazy(() =>
  import('./pages/AIMentorPage').then((m) => ({ default: m.AIMentorPage }))
);
const SubmissionsPage = lazy(() =>
  import('./pages/SubmissionsPage').then((m) => ({ default: m.SubmissionsPage }))
);
const EvidenceJudgingPage = lazy(() =>
  import('./pages/EvidenceJudgingPage').then((m) => ({ default: m.EvidenceJudgingPage }))
);
const SponsorAnalyticsPage = lazy(() =>
  import('./pages/SponsorAnalyticsPage').then((m) => ({ default: m.SponsorAnalyticsPage }))
);
const DiagnosticsPage = lazy(() =>
  import('./pages/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);
const AdminConsolePage = lazy(() =>
  import('./pages/AdminConsolePage').then((m) => ({ default: m.AdminConsolePage }))
);
const HackathonDetailPage = lazy(() =>
  import('./pages/HackathonDetailPage').then((m) => ({ default: m.HackathonDetailPage }))
);
const PublicWinnersPage = lazy(() =>
  import('./pages/PublicWinnersPage').then((m) => ({ default: m.PublicWinnersPage }))
);
const CertificatesPage = lazy(() =>
  import('./pages/CertificatesPage').then((m) => ({ default: m.CertificatesPage }))
);
const PublicCertificateVerifyPage = lazy(() =>
  import('./pages/PublicCertificateVerifyPage').then((m) => ({
    default: m.PublicCertificateVerifyPage
  }))
);
const PrizesPage = lazy(() =>
  import('./pages/PrizesPage').then((m) => ({ default: m.PrizesPage }))
);
const AppealsPage = lazy(() =>
  import('./pages/AppealsPage').then((m) => ({ default: m.AppealsPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center text-sm text-[#64748B]">
      Loading workspace...
    </div>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#EFF6FF] ml-ambient-canvas flex items-center justify-center text-sm text-[#64748B]">
        Loading workspace...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  return <DashboardLayout key={user.uid}>{children}</DashboardLayout>;
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppBackNavigationManager />
            <ErrorBoundary>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/auth" element={<AuthPage />} />
                <Route
                  path="/hackathons/:hackathonId/winners"
                  element={<PublicWinnersPage />}
                />
                <Route
                  path="/certificates/:certificateId"
                  element={<PublicCertificateVerifyPage />}
                />
                <Route
                  path="/app"
                  element={
                    <ProtectedRoute>
                      <OverviewDashboard />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/discover"
                  element={
                    <ProtectedRoute>
                      <DiscoveryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/hackathons/:hackathonId"
                  element={
                    <ProtectedRoute>
                      <HackathonDetailPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/admin"
                  element={
                    <ProtectedRoute>
                      <RoleGuard requireAdmin>
                        <AdminConsolePage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/organizer"
                  element={
                    <ProtectedRoute>
                      <RoleGuard requireOrganizerOrAdmin>
                        <OrganizerStudioPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/builder"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['participant']}>
                        <BuilderWorkspacePage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/teams"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['participant', 'organizer', 'admin']}>
                        <TeamsMatchingPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/mentor"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['participant']}>
                        <AIMentorPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/submissions"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['participant', 'organizer', 'admin']}>
                        <SubmissionsPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route path="/app/judging" element={<Navigate to="/app/judging-v2" replace />} />
                <Route
                  path="/app/judging-v2"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['judge', 'organizer', 'admin']}>
                        <EvidenceJudgingPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/sponsors"
                  element={
                    <ProtectedRoute>
                      <RoleGuard allowedRoles={['organizer', 'sponsor', 'admin']}>
                        <SponsorAnalyticsPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/diagnostics"
                  element={
                    <ProtectedRoute>
                      <RoleGuard requireAdmin>
                        <DiagnosticsPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/notifications"
                  element={
                    <ProtectedRoute>
                      <NotificationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/certificates"
                  element={
                    <ProtectedRoute>
                      <CertificatesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/prizes"
                  element={
                    <ProtectedRoute>
                      <PrizesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/appeals"
                  element={
                    <ProtectedRoute>
                      <AppealsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/reports"
                  element={
                    <ProtectedRoute>
                      <RoleGuard requireOrganizerOrAdmin>
                        <ReportsPage />
                      </RoleGuard>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app/profile"
                  element={
                    <ProtectedRoute>
                      <ProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </BrowserRouter>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
