import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { PrivacyProvider } from './context/PrivacyContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <AuthProvider>
      <PrivacyProvider>
        <App />
      </PrivacyProvider>
    </AuthProvider>
  </ThemeProvider>
);

// Register Service Worker for PWA
if ('serviceWorker' in navigator && process.env.NODE_ENV !== 'development') {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        console.log('FinanPlan PWA Service Worker registered:', reg.scope);
      })
      .catch((err) => {
        console.log('FinanPlan SW registration error:', err);
      });
  });
}
