import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Dashboard from './Dashboard';
import Login from './pages/Login';
import History from './pages/History';

// Simple Auth Guard
const ProtectedRoute = ({ children }: { children: any }) => {
  const token = localStorage.getItem('budget_tracker_token');
  const urlParams = new URLSearchParams(window.location.search);
  const authCodeFromUrl = urlParams.get('code');

  // Allow access if a session token exists OR an OAuth exchange code is present (Dashboard will exchange it)
  if (!token && !authCodeFromUrl) {
    return <Navigate to="/login" replace />;
  }
  return children;
};

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/history"
          element={
            <ProtectedRoute>
              <History />
            </ProtectedRoute>
          }
        />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
