import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import type { UserAccount } from '../../types';
import { describeCo2 } from '../../lib/impact';

interface ImpactStripProps {
  user: UserAccount;
  currentRank: number | null;
  onOpenChallenges: () => void;
  onOpenShare: () => void;
}

/** Secondary, motivational stats — deliberately below the air information users come for. */
export function ImpactStrip({ user, currentRank, onOpenChallenges, onOpenShare }: ImpactStripProps) {
  const isNew = user.completedChallengesCount === 0;
  const stats = [
    { label: 'Clean-air points', value: user.points.toLocaleString(), note: '' },
    { label: 'Day streak', value: String(user.streakDays), note: '' },
    { label: 'CO₂e avoided', value: `${user.co2SavedKg.toFixed(1)} kg`, note: describeCo2(user.co2SavedKg) },
    { label: 'Community rank', note: '', value: user.privacy.leaderboardOptIn && currentRank ? `#${currentRank}` : 'Hidden' },
  ];

  return (
    <Card aria-labelledby="impact-title">
      <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="lg:max-w-xs">
          <h2 id="impact-title" className="font-display text-[15px] font-semibold leading-6 tracking-[-0.01em] text-slate-900 dark:text-slate-50">
            Your impact
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-slate-500 dark:text-slate-400">
            {isNew ? 'Log your first clean-air action to start a streak.' : `${user.completedChallengesCount} clean-air actions logged so far.`}
          </p>
        </div>

        <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4 lg:max-w-2xl">
          {stats.map((s) => (
            <div key={s.label}>
              <dt className="text-xs text-slate-500 dark:text-slate-400">{s.label}</dt>
              <dd className="mt-0.5 font-display text-xl font-semibold tracking-[-0.02em] text-slate-900 tabular-nums dark:text-white">{s.value}</dd>
              {s.note && <dd className="mt-0.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{s.note}</dd>}
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={onOpenChallenges}>
            {isNew ? 'Start a challenge' : 'Challenges'}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button size="sm" variant="ghost" onClick={onOpenShare}>
            Share
          </Button>
        </div>
      </div>
    </Card>
  );
}
