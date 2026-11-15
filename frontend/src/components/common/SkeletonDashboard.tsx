export function SkeletonDashboard() {
  return (
    <div className="space-y-8 animate-pulse pb-10">
      {/* Hero Recommendation Skeleton */}
      <div className="rounded-2xl border border-border/60 bg-surface/60 p-6 md:p-8 backdrop-blur-xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="h-6 w-24 rounded-full bg-border/80" />
          <div className="h-4 w-32 rounded bg-border/60" />
        </div>
        <div className="h-8 w-3/4 rounded-lg bg-border/80 mb-3" />
        <div className="h-4 w-1/2 rounded bg-border/60 mb-6" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-border/40 p-3" />
          ))}
        </div>
      </div>

      {/* Quick Stats Grid Skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-2xl border border-border/60 bg-surface/60 p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="h-4 w-24 rounded bg-border/60" />
              <div className="h-8 w-8 rounded-xl bg-border/50" />
            </div>
            <div className="h-8 w-28 rounded bg-border/80 mb-2" />
            <div className="h-3 w-36 rounded bg-border/50" />
          </div>
        ))}
      </div>

      {/* Weather and Market Skeleton Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-border/60 bg-surface/60 p-6 h-80" />
        <div className="rounded-2xl border border-border/60 bg-surface/60 p-6 h-80" />
      </div>

      {/* Calendar and Activity Skeleton Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-border/60 bg-surface/60 p-6 h-72" />
        <div className="rounded-2xl border border-border/60 bg-surface/60 p-6 h-72" />
      </div>
    </div>
  );
}

