import { ReactNode } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopNavigation } from '@/components/layout/TopNavigation';
import { Footer } from '@/components/layout/Footer';
import { FloatingAiMascot } from '@/components/layout/FloatingAiMascot';
import { useAnalytics } from '@/hooks/useAnalytics';

export function ApplicationShell({ children }: { children: ReactNode }) {
  useAnalytics();

  return (
    <div className="flex h-screen bg-background text-text-primary overflow-hidden relative font-sans">
      {/* --- Universal Branded Background with Soft Radial Glows --- */}
      <div className="fixed inset-0 pointer-events-none z-0 agrisense-bg overflow-hidden">
        {/* Animated Particles and Glow */}
        <div className="absolute inset-0 opacity-25">
          <div className="absolute top-1/4 left-1/4 w-[32rem] h-[32rem] bg-primary/15 rounded-full blur-[130px] animate-bg-pan" />
          <div
            className="absolute bottom-1/4 right-1/4 w-[30rem] h-[30rem] bg-secondary/15 rounded-full blur-[130px] animate-bg-pan"
            style={{ animationDelay: '-10s' }}
          />
        </div>

        {/* Soft Background Logo Watermark */}
        <img
          src="/logo.png"
          alt=""
          className="fixed top-[52%] left-[55%] -translate-x-1/2 -translate-y-1/2 w-[70vw] max-w-[1200px] h-auto object-contain opacity-[0.02] blur-[8px] saturate-[0.8] mix-blend-soft-light select-none pointer-events-none"
        />
      </div>

      {/* Main Application Shell Structure */}
      <div className="relative z-10 flex w-full h-full overflow-hidden">
        <Sidebar />
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
          <TopNavigation />
          <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 relative custom-scrollbar">
            <div className="max-w-7xl mx-auto flex flex-col min-h-full justify-between relative z-20">
              <div className="flex-1">
                {children}
              </div>
              <Footer />
            </div>
          </main>
        </div>
      </div>

      {/* Floating AI Assistant Mascot */}
      <FloatingAiMascot />
    </div>
  );
}
