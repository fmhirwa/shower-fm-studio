import { cn } from '@/lib/utils';

interface LevelMeterProps {
  dbLeft: number;
  dbRight: number;
  className?: string;
}

const SEGMENTS = 16;

function dbToSegments(db: number): number {
  const norm = Math.max(0, Math.min(1, (db + 54) / 54));
  return Math.round(norm * SEGMENTS);
}

export function LevelMeter({ dbLeft, dbRight, className }: LevelMeterProps) {
  const leftLit = dbToSegments(dbLeft);
  const rightLit = dbToSegments(dbRight);
  const peakDb = Math.max(dbLeft, dbRight);
  const displayDb = peakDb <= -58 ? '-∞' : `${peakDb.toFixed(0)} dB`;

  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div className="flex flex-1 flex-col gap-1">
        {[leftLit, rightLit].map((lit, ch) => (
          <div key={ch} className="grid grid-cols-16 gap-0.5">
            {Array.from({ length: SEGMENTS }).map((_, idx) => {
              const active = idx < lit;
              const isPeak = idx >= SEGMENTS - 2;
              return (
                <div
                  key={idx}
                  className={cn(
                    'h-1.5 rounded-[1px] transition-colors duration-75',
                    active
                      ? isPeak
                        ? 'bg-[#FF4400]'
                        : 'bg-zinc-200'
                      : 'bg-zinc-800/80'
                  )}
                />
              );
            })}
          </div>
        ))}
      </div>
      <span className="w-12 text-right font-mono text-[11px] text-zinc-400 tabular-nums">
        {displayDb}
      </span>
    </div>
  );
}
