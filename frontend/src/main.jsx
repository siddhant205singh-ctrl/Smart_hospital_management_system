import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { GoogleOAuthProvider } from '@react-oauth/google';
import App from './App';
import './index.css';
import './i18n/i18n';
import { AuthProvider } from './contexts/AuthContext';
import { SocketProvider } from './contexts/SocketContext';
import { ThemeA11yProvider } from './contexts/ThemeA11yContext';
import { ToastProvider } from './contexts/ToastContext';

const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || 'unconfigured-google-client-id';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <GoogleOAuthProvider clientId={googleClientId}>
      <BrowserRouter>
        <ThemeA11yProvider>
          <AuthProvider>
            <SocketProvider>
              <ToastProvider>
                <App />
              </ToastProvider>
            </SocketProvider>
          </AuthProvider>
        </ThemeA11yProvider>
      </BrowserRouter>
    </GoogleOAuthProvider>
  </React.StrictMode>
);
