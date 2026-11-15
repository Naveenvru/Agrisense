import { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface AnimatedCardProps {
  children: ReactNode;
  className?: string;
  delay?: number;
  onClick?: () => void;
  hoverEffect?: boolean;
}

export function AnimatedCard({
  children,
  className = '',
  delay = 0,
  onClick,
  hoverEffect = true
}: AnimatedCardProps) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return (
      <div
        onClick={onClick}
        className={`rounded-2xl border border-border/80 bg-surface/80 p-6 shadow-md ${className}`}
      >
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay, ease: [0.16, 1, 0.3, 1] }}
      whileHover={
        hoverEffect
          ? {
              y: -4,
              transition: { duration: 0.25, ease: 'easeOut' }
            }
          : undefined
      }
      onClick={onClick}
      className={`rounded-2xl border border-border/80 bg-surface/85 backdrop-blur-xl p-6 shadow-md transition-shadow hover:shadow-xl hover:border-primary/40 ${className}`}
    >
      {children}
    </motion.div>
  );
}

