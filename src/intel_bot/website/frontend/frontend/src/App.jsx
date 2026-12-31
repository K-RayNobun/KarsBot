import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { loadConfig } from './lib/config';
import { createSocket } from './lib/socket';
import { getToken } from './lib/api';
import ProtectedRoute from './components/ProtectedRoute';
import Navbar from './components/Navbar';
import { UndoProvider } from './components/Undo';
import AuthSelector from './components/AuthSelector';
import AuthForm from './components/AuthForm';
import WhatsAppSync from './pages/WhatsAppSync';
import OnboardingGroups from './pages/OnboardingGroups';
import Registry from './pages/Registry';
import CarDetail from './pages/CarDetail';
import MemberProfile from './pages/MemberProfile';
import MySpace from './pages/MySpace';
import InventoryDetail from './pages/InventoryDetail';
import Place from './pages/Place';
import Hub from './pages/Hub';
import Activity from './pages/Activity';
import Publish from './pages/Publish';
import Sales from './pages/Sales';
import Notifications from './pages/Notifications';
import Profile from './pages/Profile';
import PlacePost from './pages/PlacePost';
import PlaceProposals from './pages/PlaceProposals';
import FAQ from './pages/FAQ';
import Contact from './pages/Contact';
import NotFound from './pages/NotFound';
import CalibrationWidget from './components/dev/CalibrationWidget';

const PUBLIC_AUTH_ROUTES = /^\/onboarding(\/(login|signup))?$/;
/** The app opens on the Hub, first visit like the next ones (brief §4). */
export const HOME = '/hub';

/** Auth screens: a user who arrives already signed in is sent to the Hub.
 *  A token obtained on this screen (login / signup / visitor) does not redirect
 *  here: the form navigates to the WhatsApp step itself. */
function OnboardingGate({ children }) {
  const { isAuthenticated } = useAuth();
  const arrivalToken = useRef(getToken());
  if (isAuthenticated && getToken() === arrivalToken.current) return <Navigate to={HOME} replace />;
  return children;
}

/** Frame of the authenticated area: theme, navigation, realtime socket, scroll reset. */
function AppShell() {
  const { t } = useTranslation();
  const { isAuthenticated, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [colorMode, setColorMode] = useState(() => localStorage.getItem('colorMode') || 'dark');
  const [uiMode, setUiMode] = useState(() => localStorage.getItem('uiMode') || 'premium');
  const [calibration, setCalibration] = useState(false);
  useEffect(() => {
    // The calibration widget (UI audit §6) ships on demo deployments; ?calibration=1 forces it.
    loadConfig().then((c) => setCalibration(Boolean(c.demo) || new URLSearchParams(window.location.search).has('calibration'))).catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem('colorMode', colorMode);
    localStorage.setItem('uiMode', uiMode);
    const meta = document.getElementById('theme-color');
    if (meta) meta.content = colorMode === 'light' ? '#a31f1f' : '#0f1113';
    // The theme lives on the body too: the screens rendered outside the shell (auth, pairing) share it.
    document.body.classList.toggle('light-mode', colorMode === 'light');
  }, [colorMode, uiMode]);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const socket = createSocket();
    if (!socket) return undefined;
    return () => {
      socket.cleanup?.();
      socket.disconnect();
    };
  }, [isAuthenticated]);

  useEffect(() => {
    const go = (e) => { if (e.detail) navigate(e.detail); };
    window.addEventListener('kars:navigate', go);
    return () => window.removeEventListener('kars:navigate', go);
  }, [navigate]);

  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = t('app.title');
  }, [location.pathname, t]);

  const logout = () => {
    signOut();
    navigate('/onboarding');
  };
  const showNav = isAuthenticated && !PUBLIC_AUTH_ROUTES.test(location.pathname);

  return (
    <div className={`luxury-theme ${colorMode === 'light' ? 'light-mode' : ''} ${uiMode === 'standard' ? 'standard-ui' : ''}`}>
      {showNav && <Navbar onLogout={logout} colorMode={colorMode} setColorMode={setColorMode} />}
      <main id="main" className="kars-main">
        <div key={location.pathname} className="kars-route">
          <Outlet context={{ colorMode, setColorMode, uiMode, setUiMode }} />
        </div>
      </main>
      {calibration && <CalibrationWidget />}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <UndoProvider>
          <Routes>
            <Route path="/onboarding" element={<OnboardingGate><AuthSelector /></OnboardingGate>} />
            <Route path="/onboarding/login" element={<OnboardingGate><AuthForm type="LOGIN" /></OnboardingGate>} />
            <Route path="/onboarding/signup" element={<OnboardingGate><AuthForm type="SIGNUP" /></OnboardingGate>} />

            <Route element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
              <Route path="/onboarding/sync" element={<WhatsAppSync />} />
              <Route path="/onboarding/groups" element={<OnboardingGroups />} />
              <Route path="/" element={<Registry />} />
              <Route path="/hub" element={<Hub />} />
              <Route path="/activite" element={<Activity />} />
              <Route path="/publier" element={<Publish />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/profil" element={<Profile />} />
              <Route path="/membre/:id" element={<MemberProfile />} />
              <Route path="/car/:id" element={<CarDetail />} />
              <Route path="/myspace" element={<MySpace />} />
              <Route path="/inventory/:id" element={<InventoryDetail />} />
              <Route path="/place" element={<Place />} />
              <Route path="/sales" element={<Sales />} />
              <Route path="/place/:id" element={<PlacePost />} />
              <Route path="/place/:id/proposals" element={<PlaceProposals />} />
              <Route path="/faq" element={<FAQ />} />
              <Route path="/contact" element={<Contact />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </UndoProvider>
        <Toaster
          position="top-center"
          containerStyle={{ fontSize: 14, top: 70 }}
          toastOptions={{
            style: { background: '#1c1919', color: '#ffffff', border: '1px solid rgba(255, 255, 255, 0.14)', boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)', borderRadius: 12, padding: '10px 14px' },
            success: { iconTheme: { primary: '#2fcf72', secondary: '#1c1919' } },
            error: { iconTheme: { primary: '#ff8a80', secondary: '#1c1919' } },
          }}
        />
      </BrowserRouter>
    </AuthProvider>
  );
}
