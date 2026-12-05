import { addMonths, daysBetween } from './dates.ts'

// Saving-up figures for a goal, explainable from the goal itself and your
// recorded monthly averages. They describe a pace; they don't promise a date.

export type GoalStatus = 'active' | 'done' | 'archived'

export type Goal = {
  id: string
  name: string
  targetPoisha: number
  targetDate: string | null
  /** Where the money is kept. When set, progress is that account's spendable balance. */
  accountId: string | null
  /** Saved so far, updated by hand; used when no account is linked. */
  savedPoisha: number
  status: GoalStatus
  createdAt: string
}

export type GoalInput = { name: string; targetPoisha: number; targetDate?: string | null; accountId?: string | null; savedPoisha?: number; status?: GoalStatus }

export type GoalPace = 'reached' | 'on_track' | 'behind' | 'past_date' | 'no_date' | 'unknown'

export type GoalProgress = {
  goalId: string
  savedPoisha: number
  remainingPoisha: number
  /** 0–1 */
  share: number
  /** Whole months until the target date (at least 1), or null with no date or once it has passed. */
  monthsLeft: number | null
  /** What to set aside each month to reach the target by its date. */
  monthlyNeededPoisha: number | null
  /** Average monthly income minus spending over recent complete months. */
  averageNetPoisha: number | null
  /** Months to save the rest if all of the average surplus went to this goal. */
  monthsAtAverage: number | null
  estimatedDate: string | null
  pace: GoalPace
}

export function goalProgress(goal: Pick<Goal, 'id' | 'targetPoisha' | 'targetDate'>, savedPoisha: number, today: string, averageNetPoisha: number | null): GoalProgress {
  const saved = Math.max(0, savedPoisha)
  const remainingPoisha = Math.max(0, goal.targetPoisha - saved)
  const daysLeft = goal.targetDate ? daysBetween(today, goal.targetDate) : null
  const monthsLeft = daysLeft === null || daysLeft < 0 ? null : Math.max(1, Math.round(daysLeft / 30.44))
  const monthsAtAverage = remainingPoisha === 0 ? 0 : averageNetPoisha && averageNetPoisha > 0 ? Math.ceil(remainingPoisha / averageNetPoisha) : null
  const estimatedDate = monthsAtAverage === null ? null : addMonths(today, monthsAtAverage)
  let pace: GoalPace
  if (remainingPoisha === 0) pace = 'reached'
  else if (daysLeft !== null && daysLeft < 0) pace = 'past_date'
  else if (estimatedDate === null) pace = 'unknown'
  else if (!goal.targetDate) pace = 'no_date'
  else pace = estimatedDate <= goal.targetDate ? 'on_track' : 'behind'
  return {
    goalId: goal.id,
    savedPoisha: saved,
    remainingPoisha,
    share: Math.min(1, saved / goal.targetPoisha),
    monthsLeft,
    monthlyNeededPoisha: monthsLeft === null || remainingPoisha === 0 ? null : Math.ceil(remainingPoisha / monthsLeft),
    averageNetPoisha,
    monthsAtAverage,
    estimatedDate,
    pace,
  }
}

/** What every goals endpoint returns: all goals with their progress. */
export type GoalsResponse = { goals: Goal[]; progress: GoalProgress[]; monthsUsed: string[]; today: string }
