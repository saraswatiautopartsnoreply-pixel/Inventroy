import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './modern.css';
import './theme-colors.css';
import './theme.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

import './vehicle-search.css';
import './inventory-stock.css';
import './sales-window.css';
import './modal-viewport.css';
