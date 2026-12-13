import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { scrubUrl } from './boot';
scrubUrl();                                   // first: secrets leave the address bar before anything can read it
import { App } from './App';
import { initAnalytics } from './analytics';
import './theme/themes.css';
import './styles.css';
import { applyTheme, savedThemeId } from './theme/theme';
applyTheme(savedThemeId());
initAnalytics();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
