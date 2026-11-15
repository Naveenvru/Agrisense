import { ReactNode, ButtonHTMLAttributes } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Loader2 } from 'lucide-react';

interface AnimatedButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  isLoading?: boolean;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}

export function AnimatedButton({
  children,
  isLoading = false,
  variant = 'primary',
  size = 'md',
  icon,
  className = '',
  disabled,
  ...props
}: AnimatedButtonProps) {
  const shouldReduceMotion = useReducedMotion();

  const variantStyles = {
    primary:
      'bg-primary text-primary-foreground shadow-md shadow-primary/20 hover:bg-primary/90 hover:shadow-lg hover:shadow-primary/30 border border-primary/20',
    secondary:
      'bg-surface text-text-primary border border-border hover:bg-hover hover:border-primary/40 shadow-sm',
    outline:
      'bg-transparent text-text-primary border border-border hover:border-primary/50 hover:bg-primary/5',
    ghost:
      'bg-transparent text-text-secondary hover:text-text-primary hover:bg-surface',
    destructive:
      'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-md shadow-destructive/20'
  };

  const sizeStyles = {
    sm: 'px-3 py-1.5 text-xs font-semibold rounded-lg gap-1.5',
    md: 'px-4 py-2 text-sm font-semibold rounded-xl gap-2',
    lg: 'px-6 py-3 text-base font-bold rounded-xl gap-2.5'
  };

  const baseClasses = `inline-flex items-center justify-center font-medium transition-all select-none focus:outline-none focus:ring-2 focus:ring-primary/40 focus:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none ${variantStyles[variant]} ${sizeStyles[size]} ${className}`;

  if (shouldReduceMotion) {
    return (
      <button className={baseClasses} disabled={disabled || isLoading} {...props}>
        {isLoading ? <Loader2 className="h-4 w-4 animate-spin text-current" /> : icon}
        {children}
      </button>
    );
  }

  return (
    <motion.button
      whileHover={{ scale: disabled || isLoading ? 1 : 1.015 }}
      whileTap={{ scale: disabled || isLoading ? 1 : 0.975 }}
      transition={{ duration: 0.15, ease: 'easeInOut' }}
      className={baseClasses}
      disabled={disabled || isLoading}
      {...(props as any)}
    >
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-current" />
      ) : (
        icon && <span className="transition-transform group-hover:scale-110">{icon}</span>
      )}
      {children}
    </motion.button>
  );
}

