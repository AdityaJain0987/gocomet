import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Route, Routes, Link } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import Dashboard from './pages/Dashboard.jsx';
import AuctionList from './pages/AuctionList.jsx';
import CreateRfq from './pages/CreateRfq.jsx';
import AuctionDetails from './pages/AuctionDetails.jsx';
import Suppliers from './pages/Suppliers.jsx';
import { EmptyState } from './components/common.jsx';
import './styles.css';

function NotFound() {
  return (
    <EmptyState title="Page not found">
      <Link to="/">Go to the dashboard</Link>
    </EmptyState>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="auctions" element={<AuctionList />} />
          <Route path="auctions/new" element={<CreateRfq />} />
          <Route path="auctions/:id" element={<AuctionDetails />} />
          <Route path="suppliers" element={<Suppliers />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
