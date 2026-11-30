import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import LoginPage from './pages/LoginPage';
import TrackPage from './pages/TrackPage';
import AdminLayout from './components/admin/AdminLayout';
import DashboardHome from './pages/admin/DashboardHome';
import SosListPage from './pages/admin/SosListPage';
import SosDetailPage from './pages/admin/SosDetailPage';
import UsersPage from './pages/admin/UsersPage';
import UserDetailPage from './pages/admin/UserDetailPage';
import SettingsPage from './pages/admin/SettingsPage';
import { getAdminToken } from './config/api';

// Admin-only pages: send to login when there is no admin session
function RequireAdmin({ children }) {
  return getAdminToken() ? children : <Navigate to="/admin/login" replace />;
}

// "/" is the public landing page (a static file, not React: NGINX "location = /" and vite.config.js).
// Any unknown path, the old admin paths (/login, /dashboard, ...) included, does a full load of "/"
// so the public never lands on the admin login by accident.
function ToLanding() {
  // React itself was served at "/": the server is not set up for the landing page yet.
  // Reloading "/" would loop forever, so go to the dashboard as before.
  const atRoot = window.location.pathname === '/';
  React.useEffect(() => { if (!atRoot) window.location.replace('/'); }, [atRoot]);
  return atRoot ? <Navigate to="/admin/dashboard" replace /> : null;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Admin dashboard: everything under /admin (moved from the root on 19 Nov 2026) */}
        <Route path="/admin/login" element={<LoginPage />} />
        <Route path="/admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardHome />} />
          <Route path="sos" element={<SosListPage />} />
          <Route path="sos/:alertId" element={<SosDetailPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="users/:userId" element={<UserDetailPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        {/* Guardian WhatsApp links: public, no admin login. Do not move: links already sent use /track/ */}
        <Route path="/track" element={<TrackPage />} />
        <Route path="/track/:alertId" element={<TrackPage />} />
        {/* Short link in the SOS WhatsApp (backend/src/utils/trackLink.js) */}
        <Route path="/t/:code" element={<TrackPage />} />
        <Route path="*" element={<ToLanding />} />
      </Routes>
    </BrowserRouter>
  );
}
