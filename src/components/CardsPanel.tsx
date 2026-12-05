import { useI18n } from '../app/i18n'
import type { Bootstrap, CardSummary } from '../lib/api-types'
import { Link } from '../app/Link'
import { Card, Money } from './ui'

/** Every active credit card: what's owed, credit left, and the current statement. */
export function CardsPanel({ data }: { data: Bootstrap }) {
  const { t } = useI18n()
  const cards = data.cards.flatMap(card => {
    const account = data.accounts.find(item => item.id === card.accountId)
    return account ? [{ card, name: account.name }] : []
  })
  if (!cards.length) return null
  return (
    <Card aria-labelledby="cards-title">
      <h2 id="cards-title" className="mb-3 font-bold">{t('Credit cards')}</h2>
      <ul className="grid gap-4">
        {cards.map(({ card, name }) => <CardRow key={card.accountId} card={card} name={name} today={data.today} />)}
      </ul>
      <p className="mt-3 text-xs text-muted">{t('Record a card payment as a Transfer from your bank to the card.')}</p>
    </Card>
  )
}

function CardRow({ card, name, today }: { card: CardSummary; name: string; today: string }) {
  const { t, money: formatBDT, date: formatDate, number } = useI18n()
  const statement = card.statement
  const used = card.utilization === null ? null : Math.round(card.utilization * 100)
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-semibold">{name}</span>
        <span className="text-sm text-muted">{t('Owed')} <Money poisha={card.owedPoisha} className="font-semibold text-ink" /></span>
      </div>
      {card.creditLimitPoisha !== null && card.availableCreditPoisha !== null && used !== null && (
        <div className="mt-1.5">
          <div className="h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label={t('{name} limit used', { name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, used)}>
            <div className={`h-full rounded-full ${used > 100 ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${Math.min(100, used)}%` }} />
          </div>
          <p className={`mt-1 text-sm ${card.availableCreditPoisha < 0 ? 'font-semibold text-danger' : 'text-muted'}`}>
            {card.availableCreditPoisha < 0
              ? t('{amount} over the limit', { amount: formatBDT(-card.availableCreditPoisha) })
              : t('{available} available of {limit} · {percent}% used', { available: formatBDT(card.availableCreditPoisha), limit: formatBDT(card.creditLimitPoisha), percent: number(used) })}
          </p>
        </div>
      )}
      {statement ? (
        <div className={`mt-2 rounded-xl px-3 py-2 text-sm ${statement.status === 'overdue' ? 'bg-danger-soft text-danger' : statement.status === 'due' ? 'bg-warn-soft text-warn' : 'bg-paper text-muted'}`}>
          {statement.status === 'nothing_due' && t('Nothing due from the statement of {date}.', { date: formatDate(statement.closedOn, today) })}
          {statement.status === 'paid' && t('The statement of {date} is paid.', { date: formatDate(statement.closedOn, today) })}
          {(statement.status === 'due' || statement.status === 'overdue') && (
            <>
              <p className="font-semibold">
                {statement.status === 'overdue'
                  ? t('{amount} was due {date}', { amount: formatBDT(statement.remainingPoisha), date: formatDate(statement.dueOn, today) })
                  : t('Pay {amount} by {date}', { amount: formatBDT(statement.remainingPoisha), date: formatDate(statement.dueOn, today) })}
              </p>
              <p>
                {t('Statement of {date}: {amount}', { date: formatDate(statement.closedOn, today), amount: formatBDT(statement.statementPoisha) })}
                {statement.paidPoisha > 0 && ` · ${t('{amount} paid', { amount: formatBDT(statement.paidPoisha) })}`}
                {statement.minimumRemainingPoisha !== null && ` · ${statement.minimumRemainingPoisha > 0 ? t('Minimum {amount}', { amount: formatBDT(statement.minimumRemainingPoisha) }) : t('Minimum paid')}`}
              </p>
            </>
          )}
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">{t('Set the statement and due days in')} <Link to="/settings" className="font-semibold text-brand underline">{t('Settings')}</Link> {t('to track what’s due.')}</p>
      )}
    </li>
  )
}
