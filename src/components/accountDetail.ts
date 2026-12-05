import { useI18n } from '../app/i18n'
import type { Account, AccountKind } from '../lib/api-types'
import { restrictedUsablePoisha, spendablePoisha } from '../lib/accounts'

export const KIND_TEXT: Record<AccountKind, string> = { cash: 'Cash', bank: 'Bank', mobile_wallet: 'Mobile wallet', credit_card: 'Credit card', other: 'Other' }

/** One line under an account's name: its type, and what of it you can actually use. */
export function useAccountDetail() {
  const { t, money: formatBDT } = useI18n()
  return (account: Account) => {
    const parts = [t(KIND_TEXT[account.kind])]
    if (account.isArchived) parts.push(t('Archived'))
    else if (account.kind === 'credit_card') {
      const owed = Math.max(0, -account.balancePoisha)
      parts.push(account.creditLimitPoisha
        ? t('{available} available of {limit}', { available: formatBDT(account.creditLimitPoisha - owed), limit: formatBDT(account.creditLimitPoisha) })
        : t('{amount} owed', { amount: formatBDT(owed) }))
    }
    else if (account.isRestricted) parts.push(t('Restricted: {amount} usable where accepted', { amount: formatBDT(restrictedUsablePoisha(account)) }))
    else if (account.minimumBalancePoisha > 0) parts.push(t('{amount} spendable', { amount: formatBDT(spendablePoisha(account)) }))
    return parts.join(' · ')
  }
}
