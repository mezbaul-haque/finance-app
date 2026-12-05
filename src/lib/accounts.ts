import type { Account } from './api-types.ts'

// What each account lets you spend. Explainable from the account's own settings:
// a balance above the bank's minimum is spendable; a restricted balance is not,
// unless you say the place you're paying accepts it.

type Limits = Pick<Account, 'kind' | 'balancePoisha' | 'minimumBalancePoisha' | 'isRestricted'>

/** Money you could take out or pay with anywhere: balance above the minimum, never below zero. */
export function spendablePoisha(account: Limits): number {
  if (account.kind === 'credit_card' || account.isRestricted) return 0
  return Math.max(0, account.balancePoisha - account.minimumBalancePoisha)
}

/** Balance above the minimum in a restricted account: usable only where it's accepted. */
export function restrictedUsablePoisha(account: Limits): number {
  if (account.kind === 'credit_card' || !account.isRestricted) return 0
  return Math.max(0, account.balancePoisha - account.minimumBalancePoisha)
}

/** What's owed: any negative balance, such as a credit card you've used. */
export const owedPoisha = (account: Pick<Account, 'balancePoisha'>) => Math.max(0, -account.balancePoisha)

export type FundsBreakdown = {
  /** Spendable minus owed: what purchase guidance counts as available. */
  availablePoisha: number
  spendablePoisha: number
  owedPoisha: number
  /** Held back by minimum balances (only the part the account actually holds). */
  heldByMinimumPoisha: number
  /** In restricted accounts and not counted. */
  restrictedExcludedPoisha: number
  /** In restricted accounts you said this purchase can use. */
  restrictedIncludedPoisha: number
}

export function fundsBreakdown(accounts: Account[], usableRestrictedIds: string[] = []): FundsBreakdown {
  let spendable = 0, owed = 0, held = 0, excluded = 0, included = 0
  for (const account of accounts) {
    if (account.isArchived) continue
    spendable += spendablePoisha(account)
    owed += owedPoisha(account)
    if (account.kind !== 'credit_card') held += Math.min(Math.max(0, account.balancePoisha), account.minimumBalancePoisha)
    const restricted = restrictedUsablePoisha(account)
    if (usableRestrictedIds.includes(account.id)) included += restricted
    else excluded += restricted
  }
  return {
    availablePoisha: spendable + included - owed,
    spendablePoisha: spendable,
    owedPoisha: owed,
    heldByMinimumPoisha: held,
    restrictedExcludedPoisha: excluded,
    restrictedIncludedPoisha: included,
  }
}
