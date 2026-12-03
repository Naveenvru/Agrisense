import { useState, useEffect } from 'react';
import { dashboardService } from '../../services/dashboard.service';
import { TaskData } from '@/types/dashboard/Task';
import { TaskCard } from '@/components/cards/TaskCard';
import { TaskCardSkeleton } from '@/components/cards/skeletons/TaskAndActivitySkeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { EmptyState } from '@/components/common/EmptyState';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Calendar as CalendarIcon, CalendarCheck2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '@/config/routes';

export function CalendarSection() {
  const [tasks, setTasks] = useState<TaskData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const navigate = useNavigate();

  const loadData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await dashboardService.getTasks();
      setTasks(data);
    } catch (err: any) {
      setError(err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <section className="h-full flex flex-col">
      <SectionHeader 
        title="Crop Calendar"
        subtitle="Growth milestones & daily agronomic tasks" 
        action={
          <button
            type="button"
            onClick={() => navigate(ROUTES.CALENDAR)}
            className="text-xs font-semibold text-primary hover:underline flex items-center gap-1"
          >
            <CalendarCheck2 className="w-3.5 h-3.5" /> Full Calendar
          </button>
        }
      />
      <Card className="glass hover-card flex-1 overflow-hidden group border-border/80 flex flex-col justify-between">
        {/* Visual Crop Growth Header Banner */}
        <div className="relative h-20 w-full overflow-hidden bg-surface">
          <img
            src="/images/dashboard/crop-calendar.jpg"
            alt="Crop growth stages"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/60 to-black/30" />
          <div className="absolute inset-0 p-3.5 px-5 flex items-end justify-between">
            <span className="text-xs font-semibold text-white drop-shadow flex items-center gap-1.5">
              <CalendarIcon className="w-3.5 h-3.5 text-emerald-400" /> Scheduled Field Tasks
            </span>
            <span className="text-[11px] font-medium text-emerald-300 bg-black/40 backdrop-blur-md px-2.5 py-0.5 rounded-full border border-white/15">
              {tasks.length} active
            </span>
          </div>
        </div>

        <CardContent className="p-5 flex-1 flex flex-col gap-3">
          {isLoading ? (
            <>
              <TaskCardSkeleton />
              <TaskCardSkeleton />
              <TaskCardSkeleton />
            </>
          ) : error ? (
            <ErrorState title="Calendar Unavailable" message={error.message} onRetry={loadData} />
          ) : tasks.length === 0 ? (
            <EmptyState 
              icon={<CalendarIcon className="w-8 h-8" />}
              title="No Tasks Today"
              description="Enjoy your day! All scheduled irrigations and treatments are up to date."
            />
          ) : (
            tasks.map(task => <TaskCard key={task.id} task={task} />)
          )}
        </CardContent>
      </Card>
    </section>
  );
}
