import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/index.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

import './vehicle-search.css';
import './inventory-stock.css';
import './sales-window.css';
import './components/inventory/inventory-workspace.css';
import './styles/components/modal-viewport.css';
