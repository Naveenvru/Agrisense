import { useState, useRef, useEffect, useCallback } from 'react';
import { Bell, AlertTriangle, CheckCircle2, Clock, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/axios';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '@/config/routes';

interface NotificationHistoryJob {
  id: string;
  category: string;
  scheduledAt: string;
  status: string;
  retryCount?: number;
}

export function NotificationDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [jobs, setJobs] = useState<NotificationHistoryJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await apiClient.get('/notifications/preferences/history');
      setJobs(Array.isArray(data) ? data.slice(0, 6) : []);
    } catch {
      setError('Unable to load notification activity.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadJobs();
    }
  }, [isOpen, loadJobs]);

  const activeCount = jobs.filter((j) => j.status === 'pending' || j.status === 'retrying').length;

  return (
    <div className="relative" ref={dropdownRef}>
      <Button
        variant="ghost"
        size="icon"
        className="relative hover:bg-primary/5 transition-colors rounded-full"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Notifications"
        aria-expanded={isOpen}
      >
        <Bell className="w-5 h-5 text-text-secondary" />
        {activeCount > 0 && (
          <span className="absolute top-1.5 right-2 w-2 h-2 bg-error rounded-full" />
        )}
      </Button>

      {isOpen && (
        <div className="absolute right-0 mt-3 w-80 md:w-96 bg-background/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-200 overflow-hidden">
          <div className="p-4 border-b border-border bg-surface/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-text-primary">Notifications</h3>
              {jobs.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-surface text-text-secondary border border-border text-[10px] font-bold">
                  {jobs.length} Recent
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadJobs()}
              className="text-xs font-medium text-primary hover:text-primary/80 transition-colors"
            >
              Refresh
            </button>
          </div>

          <div className="max-h-[350px] overflow-y-auto custom-scrollbar bg-background">
            {loading ? (
              <p className="p-5 text-xs text-text-secondary text-center">Loading notification activity…</p>
            ) : error ? (
              <p className="p-5 text-xs text-error text-center">{error}</p>
            ) : jobs.length === 0 ? (
              <p className="p-5 text-xs text-text-secondary text-center">
                No notification delivery jobs recorded yet. Configure alert preferences in Notifications.
              </p>
            ) : (
              jobs.map((job) => {
                const failed = job.status === 'failed';
                const sent = job.status === 'sent' || job.status === 'delivered';
                return (
                  <div
                    key={job.id}
                    onClick={() => {
                      setIsOpen(false);
                      navigate(ROUTES.NOTIFICATIONS);
                    }}
                    className="p-4 border-b border-border/50 hover:bg-surface/50 transition-colors cursor-pointer flex gap-3"
                  >
                    <div
                      className={`p-2 rounded-xl shrink-0 h-fit border ${
                        failed
                          ? 'bg-error/10 text-error border-error/30'
                          : sent
                            ? 'bg-success/10 text-success border-success/30'
                            : 'bg-info/10 text-info border-info/30'
                      }`}
                    >
                      {failed ? (
                        <AlertTriangle className="w-4 h-4" />
                      ) : sent ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Clock className="w-4 h-4" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-start gap-2 mb-1">
                        <h4 className="text-sm font-bold text-text-primary capitalize truncate">
                          {job.category.replace(/_/g, ' ')}
                        </h4>
                        <span className="text-[10px] font-medium text-text-secondary shrink-0">
                          {new Date(job.scheduledAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs text-text-secondary">
                        Status: <span className="font-medium capitalize">{job.status}</span>
                        {job.retryCount ? ` · Retries: ${job.retryCount}` : ''}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="p-2 border-t border-border bg-surface/50">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                navigate(ROUTES.NOTIFICATIONS);
              }}
              className="w-full flex items-center justify-center gap-2 py-2 text-xs font-bold text-text-secondary hover:text-primary transition-colors"
            >
              Open Notification Settings & History <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
