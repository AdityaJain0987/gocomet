import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import Icon from './Icon.jsx';
import { useServerNow } from '../lib/hooks.js';

const NAV = [
  { to: '/', label: 'Overview', icon: 'overview', end: true },
  { to: '/auctions', label: 'Auctions', icon: 'auctions' },
  { to: '/auctions/new', label: 'New RFQ', icon: 'plus' },
  { to: '/suppliers', label: 'Suppliers', icon: 'suppliers' },
];

// "Auctions" stays active on a details page, but not on the New RFQ page.
function isActive(item, path) {
  if (item.end) return path === item.to;
  if (item.to === '/auctions') return path.startsWith('/auctions') && path !== '/auctions/new';
  return path.startsWith(item.to);
}

export default function Layout() {
  const location = useLocation();
  const now = useServerNow();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-text">
            GoComet
            <small>RFQ Auctions</small>
          </span>
        </Link>
        <button type="button" className="menu-toggle" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu" aria-expanded={menuOpen}>
          <Icon name={menuOpen ? 'x' : 'menu'} size={18} />
        </button>

        <nav className="side-nav">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={isActive(item, location.pathname) ? 'active' : ''}
              aria-current={isActive(item, location.pathname) ? 'page' : undefined}
            >
              <Icon name={item.icon} size={17} />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="side-foot">
          <div className="server-clock" title="Server time. All auction times follow this clock.">
            <span className="live-dot" aria-hidden="true" />
            <div>
              <span className="server-clock-label">Server time</span>
              <span className="server-clock-value">
                {new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="page" key={location.pathname}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
