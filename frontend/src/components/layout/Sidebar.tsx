import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { SIDEBAR_ITEMS } from '@/config/sidebar';
import { Activity, CloudRain, TrendingUp, X, Sparkles } from 'lucide-react';
import { ROUTES } from '@/config/routes';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/context/AuthContext';

export function Sidebar() {
  const location = useLocation();
  const { t } = useTranslation();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentRole = (user?.role || 'farmer').toLowerCase() as 'farmer' | 'buyer' | 'admin';

  const visibleItems = SIDEBAR_ITEMS.filter((item) => {
    if (!item.roles) return true;
    return item.roles.includes(currentRole);
  });

  useEffect(() => {
    const handleToggle = () => setMobileOpen((prev) => !prev);
    const handleClose = () => setMobileOpen(false);

    window.addEventListener('toggle-mobile-sidebar', handleToggle);
    window.addEventListener('close-mobile-sidebar', handleClose);
    return () => {
      window.removeEventListener('toggle-mobile-sidebar', handleToggle);
      window.removeEventListener('close-mobile-sidebar', handleClose);
    };
  }, []);

  // Close mobile sidebar on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const homeRoute = currentRole === 'buyer' ? ROUTES.MARKETPLACE : ROUTES.DASHBOARD;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-surface/95 backdrop-blur-2xl border-r border-border/80 shadow-2xl relative select-none">
      {/* Brand Header */}
      <div className="p-5 pb-3 flex items-center justify-between border-b border-border/60">
        <Link to={homeRoute} className="flex items-center gap-3 group">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-surface border border-primary/25 p-1 shadow-md group-hover:border-primary/60 transition-all">
            <img
              src="/logo.png"
              alt="AgriSense"
              className="h-full w-full object-contain group-hover:scale-105 transition-transform"
            />
          </div>
          <div className="flex flex-col">
            <span className="text-lg font-black tracking-tight text-text-primary">
              Agri<span className="text-primary">Sense</span>
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary flex items-center gap-1">
              {currentRole === 'buyer' ? (
                <>🛒 Customer Portal</>
              ) : currentRole === 'admin' ? (
                <>🛡️ Admin Portal</>
              ) : (
                <>🌾 Farmer Portal</>
              )}
            </span>
          </div>
        </Link>

        {/* Mobile close button */}
        <button
          onClick={() => setMobileOpen(false)}
          className="md:hidden p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover transition-colors"
          aria-label="Close menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <div className="flex-1 overflow-y-auto py-4 px-3 custom-scrollbar">
        <div className="px-3 pb-2 text-[11px] font-bold uppercase tracking-wider text-text-secondary/70 flex items-center justify-between">
          <span>Navigation</span>
          <span className="text-[9px] font-semibold text-primary/80 uppercase">
            {currentRole}
          </span>
        </div>
        <nav className="space-y-1">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              location.pathname === item.href ||
              (item.href !== ROUTES.DASHBOARD && location.pathname.startsWith(`${item.href}/`));

            return (
              <Link
                key={item.href}
                to={item.href}
                className={`relative flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group ${
                  isActive
                    ? 'bg-primary/15 text-primary font-semibold shadow-sm'
                    : 'text-text-secondary hover:bg-hover hover:text-text-primary'
                }`}
              >
                {/* Active indicator bar */}
                {isActive && (
                  <motion.div
                    layoutId="activeSidebarIndicator"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-primary shadow-[0_0_8px_rgba(34,197,94,0.8)]"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  />
                )}
                <div className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-5 h-5 shrink-0 transition-transform group-hover:scale-110 ${
                      isActive ? 'text-primary' : 'text-text-secondary group-hover:text-text-primary'
                    }`}
                  />
                  <span className="truncate">{t(item.title)}</span>
                </div>
                {item.badge && (
                  <span className="text-[10px] font-bold bg-primary/20 text-primary px-1.5 py-0.5 rounded-md border border-primary/30">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Ask AgriSense AI Card */}
      <div className="p-3 border-t border-border/70 mt-auto">
        <div className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 via-surface to-surface p-3.5 relative overflow-hidden group hover:border-primary/50 transition-all shadow-md">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-xs font-bold text-text-primary flex items-center gap-1.5">
              <span className="text-primary text-sm">🌱</span> {t('AgriSense AI')}
            </h3>
            <span className="text-[9px] font-semibold bg-primary/20 text-primary px-1.5 py-0.5 rounded-full border border-primary/30">
              Active
            </span>
          </div>
          <p className="text-[10px] text-text-secondary mb-2.5">
            {t('Instant crop, market & disease intelligence')}
          </p>

          <ul className="space-y-1 mb-3">
            <li
              className="flex items-center gap-1.5 text-[11px] text-text-secondary hover:text-primary transition-colors cursor-pointer"
              onClick={() => window.dispatchEvent(new CustomEvent('open-ai-chat'))}
            >
              <Activity className="w-3 h-3 text-primary" /> {t('Diagnose Foliar Disease')}
            </li>
            <li
              className="flex items-center gap-1.5 text-[11px] text-text-secondary hover:text-info transition-colors cursor-pointer"
              onClick={() => window.dispatchEvent(new CustomEvent('open-ai-chat'))}
            >
              <CloudRain className="w-3 h-3 text-info" /> {t('Weather Risk Advisory')}
            </li>
            <li
              className="flex items-center gap-1.5 text-[11px] text-text-secondary hover:text-success transition-colors cursor-pointer"
              onClick={() => window.dispatchEvent(new CustomEvent('open-ai-chat'))}
            >
              <TrendingUp className="w-3 h-3 text-success" /> {t('APMC Price Forecast')}
            </li>
          </ul>

          <button
            onClick={() => window.dispatchEvent(new CustomEvent('open-ai-chat'))}
            className="w-full py-2 bg-primary text-primary-foreground text-xs font-bold rounded-xl hover:bg-primary/90 transition-all shadow-md shadow-primary/20 flex items-center justify-center gap-1.5 active:scale-98"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t('Open AI Assistant')}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="w-64 shrink-0 h-screen hidden md:block relative z-20">
        {sidebarContent}
      </aside>

      {/* Mobile Animated Slide-over Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            />

            {/* Slide-out Drawer */}
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 260 }}
              className="relative w-72 max-w-[85vw] h-full z-10"
            >
              {sidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
