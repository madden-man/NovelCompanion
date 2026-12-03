import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme.css';
import './app.css';
import './ornament.css';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('The page has no root element.');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
