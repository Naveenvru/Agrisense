import { Loader2 } from 'lucide-react';

export function BrandedLoader({ message = 'Growing smarter agriculture...' }: { message?: string }) {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background px-6">
      <div className="flex flex-col items-center text-center">
        <img src="/logo.png" alt="AgriSense" className="mb-6 h-20 w-20 rounded-2xl object-contain shadow-lg" />
        <Loader2 className="mb-4 h-7 w-7 animate-spin text-primary" aria-label="Loading" />
        <p className="text-sm font-medium text-text-secondary">{message}</p>
      </div>
    </div>
  );
}
