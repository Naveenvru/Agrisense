import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sprout } from 'lucide-react';

interface BrandedLoaderProps {
  message?: string;
  variant?: 'fullscreen' | 'inline' | 'card';
  subtext?: string;
}

const DEFAULT_MESSAGES = [
  'Growing your agricultural intelligence...',
  'Gathering localized microclimate & soil observations...',
  'Syncing APMC mandi prices and trade data...',
  'Calibrating precision crop advisory models...'
];

export function BrandedLoader({
  message,
  variant = 'fullscreen',
  subtext
}: BrandedLoaderProps) {
  const [msgIndex, setMsgIndex] = useState(0);

  useEffect(() => {
    if (message) return;
    const interval = setInterval(() => {
      setMsgIndex((prev) => (prev + 1) % DEFAULT_MESSAGES.length);
    }, 2400);
    return () => clearInterval(interval);
  }, [message]);

  const activeMessage = message || DEFAULT_MESSAGES[msgIndex];

  const content = (
    <div className="flex flex-col items-center text-center max-w-md px-6 select-none">
      {/* Branded Logo with Ambient Growth Aura */}
      <div className="relative mb-8 flex items-center justify-center">
        {/* Soft emerald ambient pulse */}
        <motion.div
          animate={{
            scale: [1, 1.25, 1],
            opacity: [0.35, 0.7, 0.35]
          }}
          transition={{
            duration: 3,
            repeat: Infinity,
            ease: 'easeInOut'
          }}
          className="absolute -inset-4 rounded-3xl bg-primary/25 blur-2xl"
        />

        {/* Secondary cyan highlight pulse */}
        <motion.div
          animate={{
            scale: [1.1, 0.95, 1.1],
            opacity: [0.2, 0.5, 0.2]
          }}
          transition={{
            duration: 4,
            repeat: Infinity,
            ease: 'easeInOut',
            delay: 0.5
          }}
          className="absolute -inset-2 rounded-3xl bg-secondary/20 blur-xl"
        />

        {/* Logo container */}
        <motion.div
          initial={{ scale: 0.88, opacity: 0, y: 8 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="relative z-10 flex h-24 w-24 items-center justify-center rounded-2xl bg-surface/90 border border-primary/30 p-2 shadow-2xl backdrop-blur-xl"
        >
          <img
            src="/logo.png"
            alt="AgriSense"
            className="h-full w-full object-contain drop-shadow-[0_4px_12px_rgba(34,197,94,0.35)]"
          />

          {/* Micro sprout growth badge */}
          <motion.div
            initial={{ scale: 0, rotate: -20 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ delay: 0.3, type: 'spring', stiffness: 300 }}
            className="absolute -bottom-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/40"
          >
            <Sprout className="h-4 w-4" />
          </motion.div>
        </motion.div>
      </div>

      {/* Brand Title */}
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.5 }}
        className="mb-3 flex items-center gap-2"
      >
        <span className="text-xl font-extrabold tracking-tight text-text-primary">
          Agri<span className="text-primary">Sense</span>
        </span>
        <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
          Intelligence
        </span>
      </motion.div>

      {/* Cycling Agriculture Insight Text */}
      <div className="h-8 mb-4 flex items-center justify-center overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.p
            key={activeMessage}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.35, ease: 'easeInOut' }}
            className="text-sm font-medium text-text-secondary"
          >
            {activeMessage}
          </motion.p>
        </AnimatePresence>
      </div>

      {/* Sleek Glowing Progress Line */}
      <div className="relative h-1.5 w-52 overflow-hidden rounded-full bg-surface border border-border">
        <motion.div
          animate={{
            x: ['-100%', '100%']
          }}
          transition={{
            repeat: Infinity,
            duration: 1.6,
            ease: 'easeInOut'
          }}
          className="h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_12px_rgba(34,197,94,0.8)]"
        />
      </div>

      {subtext && (
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="mt-3 text-xs text-text-secondary/70"
        >
          {subtext}
        </motion.p>
      )}
    </div>
  );

  if (variant === 'card') {
    return (
      <div className="flex min-h-[280px] w-full items-center justify-center rounded-2xl border border-border/80 bg-surface/60 p-8 backdrop-blur-md">
        {content}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div className="flex w-full items-center justify-center py-12">
        {content}
      </div>
    );
  }

  // Fullscreen default
  return (
    <div className="fixed inset-0 z-50 flex h-screen w-screen items-center justify-center bg-background/95 backdrop-blur-md">
      {/* Background ambient lighting */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full bg-primary/10 blur-[120px]" />
      </div>
      {content}
    </div>
  );
}
