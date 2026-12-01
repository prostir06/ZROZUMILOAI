import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import TourOverlay from './components/tour/TourOverlay';
import { AuthProvider } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { HandoffProvider } from './context/HandoffContext';
import { ThemeProvider } from './context/ThemeContext';
import { TourProvider } from './context/TourContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { applyThemeVars, loadThemeState, resolveThemeVars } from './themes/presets';
import './styles/index.css';
import './styles/chat.css';
import './styles/markdown.css';
import './styles/analytics.css';
import './styles/tour.css';

applyThemeVars(resolveThemeVars(loadThemeState()));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <HandoffProvider>
            <WorkspaceProvider>
              <ChatProvider>
                <TourProvider>
                  <App />
                  <TourOverlay />
                </TourProvider>
              </ChatProvider>
            </WorkspaceProvider>
          </HandoffProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
