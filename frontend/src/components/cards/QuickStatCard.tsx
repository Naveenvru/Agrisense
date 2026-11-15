import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface QuickStatCardProps {
  title: string;
  value: string;
  status: string;
  icon: ReactNode;
  trend?: 'up' | 'down' | 'neutral';
}

export function QuickStatCard({ title, value, status, icon, trend = 'neutral' }: QuickStatCardProps) {
  const shouldReduceMotion = useReducedMotion();

  const cardInner = (
    <div className="rounded-2xl border border-border/80 bg-surface/80 backdrop-blur-xl p-5 shadow-sm hover:border-primary/40 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 h-full flex items-start gap-4">
      <div className="p-3 bg-primary/10 border border-primary/20 rounded-xl text-primary shrink-0 shadow-sm shadow-primary/10">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1 truncate">{title}</p>
        <h3 className="text-2xl font-heading font-extrabold text-text-primary tracking-tight mb-1 truncate">{value}</h3>
        <p className={`text-xs font-medium truncate ${
          trend === 'up' ? 'text-primary' : 
          trend === 'down' ? 'text-destructive' : 
          'text-text-secondary/80'
        }`}>
          {status}
        </p>
      </div>
    </div>
  );

  if (shouldReduceMotion) {
    return cardInner;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="h-full"
    >
      {cardInner}
    </motion.div>
  );
}
