import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { HandoffProvider } from './context/HandoffContext';
import { NotificationProvider } from './context/NotificationContext';
import { ThemeProvider } from './context/ThemeContext';
import { TourProvider, useTour } from './context/TourContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { applyThemeVars, loadThemeState, resolveThemeVars } from './themes/presets';
import './styles/index.css';
import './styles/chat.css';
import './styles/markdown.css';
import './styles/tour.css';

const TourOverlay = React.lazy(() => import('./components/tour/TourOverlay'));

function LazyTourOverlay() {
  const { isOpen } = useTour();
  if (!isOpen) {
    return null;
  }
  return (
    <React.Suspense fallback={null}>
      <TourOverlay />
    </React.Suspense>
  );
}

applyThemeVars(resolveThemeVars(loadThemeState()));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <NotificationProvider>
          <AuthProvider>
            <HandoffProvider>
              <WorkspaceProvider>
                <ChatProvider>
                  <TourProvider>
                    <App />
                    <LazyTourOverlay />
                  </TourProvider>
                </ChatProvider>
              </WorkspaceProvider>
            </HandoffProvider>
          </AuthProvider>
        </NotificationProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
