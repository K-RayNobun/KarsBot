import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { Spinner } from './Feedback.jsx';

/** Wraps the authenticated area: redirects to the auth selector when there is no token. */
export default function ProtectedRoute({ children }) {
  const { isAuthenticated, checking } = useAuth();
  const location = useLocation();
  if (checking) return <Spinner full />;
  if (!isAuthenticated) return <Navigate to="/onboarding" replace state={{ from: location.pathname }} />;
  return children;
}
