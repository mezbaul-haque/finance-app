import { useI18n } from '../app/i18n'
import type { Account, Transfer } from '../lib/api-types'

/** "bKash → City Bank", using names the person will recognise even for archived accounts. */
export function useTransferTitle(accounts: Account[]) {
  const { t, accountLabel } = useI18n()
  return (transfer: Transfer) => {
    const name = (id: string) => {
      const account = accounts.find(item => item.id === id)
      return account ? accountLabel(account) : t('Unknown account')
    }
    return `${name(transfer.fromAccountId)} → ${name(transfer.toAccountId)}`
  }
}
