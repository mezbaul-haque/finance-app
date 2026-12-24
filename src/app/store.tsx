import { createContext, useCallback, useContext, useEffect, useMemo, useReducer } from 'react'
import type { ReactNode } from 'react'
import type { AccountBalance, AccountResult, CardSummary, Affected, Bootstrap, Category, CategoryMonth, DeleteResult, Settings, Transaction, TransactionResult, Transfer, TransferDeleteResult, TransferResult } from '../lib/api-types'
import { monthOf } from '../lib/dates'
import { api, ApiError, errorMessage, setSignedOutHandler } from './api'
import { markEntryReady } from './perf'
import { checkDevice } from './pwa'

type State =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: Bootstrap }

type Action =
  | { type: 'loaded'; data: Bootstrap }
  | { type: 'signed-out' }
  | { type: 'error'; message: string }
  | { type: 'patch'; patch: (data: Bootstrap) => Bootstrap }

const RECENT_LIMIT = 20

const byNewest = (a: Transaction | Transfer, b: Transaction | Transfer) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)

/** Applies server-confirmed totals to the cached view, touching only what changed. */
function applyAffected(data: Bootstrap, affected: Affected): Bootstrap {
  const currentMonth = monthOf(data.today)
  const month = affected.months.find(item => item.month === currentMonth) ?? data.month
  const changed = new Map(affected.categoryMonths.filter(item => item.month === currentMonth).map(item => [item.categoryId, item]))
  return {
    ...withCards(withBalances(data, affected.accounts), affected.cards),
    month,
    categoryMonths: data.categoryMonths.map(item => changed.get(item.categoryId) ?? item),
  }
}

function withBalances(data: Bootstrap, accounts: AccountBalance[]): Bootstrap {
  const balances = new Map(accounts.map(item => [item.id, item.balancePoisha]))
  return { ...data, accounts: data.accounts.map(account => (balances.has(account.id) ? { ...account, balancePoisha: balances.get(account.id)! } : account)) }
}

/** Replaces the figures for the cards given; `forAccounts` also drops cards that no longer apply. */
function withCards(data: Bootstrap, cards: CardSummary[], forAccounts: string[] = []): Bootstrap {
  const replaced = new Set([...cards.map(card => card.accountId), ...forAccounts])
  return { ...data, cards: [...data.cards.filter(card => !replaced.has(card.accountId)), ...cards] }
}

function withTransfer(data: Bootstrap, transfer: Transfer): Bootstrap {
  return { ...data, recentTransfers: [transfer, ...data.recentTransfers.filter(item => item.id !== transfer.id)].sort(byNewest).slice(0, RECENT_LIMIT) }
}

function withTransaction(data: Bootstrap, transaction: Transaction): Bootstrap {
  const recent = [transaction, ...data.recent.filter(item => item.id !== transaction.id)].sort(byNewest).slice(0, RECENT_LIMIT)
  const categories = transaction.categoryId && !data.recent.some(item => item.id === transaction.id)
    ? data.categories.map(category => (category.id === transaction.categoryId ? { ...category, recentUses: category.recentUses + 1 } : category))
    : data.categories
  return { ...data, recent, categories }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'loaded': return { status: 'ready', data: action.data }
    case 'signed-out': return { status: 'signed-out' }
    case 'error': return { status: 'error', message: action.message }
    case 'patch': return state.status === 'ready' ? { status: 'ready', data: action.patch(state.data) } : state
  }
}

type Store = {
  state: State
  reload: () => Promise<void>
  signedOut: () => void
  patch: (patch: (data: Bootstrap) => Bootstrap) => void
  transactionSaved: (result: TransactionResult) => void
  transactionDeleted: (result: DeleteResult) => void
  transferSaved: (result: TransferResult) => void
  transferDeleted: (result: TransferDeleteResult) => void
  settingsChanged: (settings: Settings) => void
  accountSaved: (result: AccountResult) => void
  categoryChanged: (category: Category) => void
  categoryMonthChanged: (item: CategoryMonth) => void
}

const StoreContext = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { status: 'loading' })

  const reload = useCallback(async () => {
    try {
      const data = await api<Bootstrap>('GET', '/api/bootstrap')
      dispatch({ type: 'loaded', data })
      markEntryReady()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) dispatch({ type: 'signed-out' })
      else dispatch({ type: 'error', message: errorMessage(error) })
    }
  }, [])

  useEffect(() => {
    setSignedOutHandler(() => dispatch({ type: 'signed-out' }))
    void reload()
  }, [reload])

  // Once per person signing in: stop the previous person's notifications on a shared device.
  const userId = state.status === 'ready' ? state.data.user.id : null
  useEffect(() => {
    if (userId) checkDevice().catch(() => undefined)
  }, [userId])

  // Actions only use dispatch, so they are stable and safe to use as effect dependencies.
  const actions = useMemo<Omit<Store, 'state'>>(() => {
    const patch = (fn: (data: Bootstrap) => Bootstrap) => dispatch({ type: 'patch', patch: fn })
    return {
      reload,
      signedOut: () => dispatch({ type: 'signed-out' }),
      patch,
      transactionSaved: result => patch(data => {
        const next = applyAffected(withTransaction(data, result.transaction), result.affected)
        return { ...next, settings: { ...next.settings, lastAccountId: result.transaction.accountId ?? next.settings.lastAccountId } }
      }),
      transactionDeleted: result => patch(data => applyAffected({ ...data, recent: data.recent.filter(item => item.id !== result.id) }, result.affected)),
      transferSaved: result => patch(data => withCards(withBalances(withTransfer(data, result.transfer), result.accounts), result.cards)),
      transferDeleted: result => patch(data => withCards(withBalances({ ...data, recentTransfers: data.recentTransfers.filter(item => item.id !== result.id) }, result.accounts), result.cards)),
      settingsChanged: settings => patch(data => ({ ...data, settings })),
      accountSaved: ({ account, cards }) => patch(data => withCards({
        ...data,
        accounts: data.accounts.some(item => item.id === account.id) ? data.accounts.map(item => (item.id === account.id ? account : item)) : [...data.accounts, account],
      }, cards, [account.id])),
      categoryChanged: category => patch(data => ({
        ...data,
        categories: data.categories.some(item => item.id === category.id) ? data.categories.map(item => (item.id === category.id ? category : item)) : [...data.categories, category],
        categoryMonths: category.kind === 'expense' && !data.categoryMonths.some(item => item.categoryId === category.id)
          ? [...data.categoryMonths, { month: monthOf(data.today), categoryId: category.id, spentPoisha: 0, budgetPoisha: null }]
          : data.categoryMonths,
      })),
      categoryMonthChanged: item => patch(data => (item.month === monthOf(data.today)
        ? { ...data, categoryMonths: data.categoryMonths.map(row => (row.categoryId === item.categoryId ? item : row)) }
        : data)),
    }
  }, [reload])

  const store = useMemo<Store>(() => ({ state, ...actions }), [state, actions])

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

// eslint-disable-next-line react/only-export-components
export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore must be used inside StoreProvider')
  return store
}

/** The loaded data; only call from screens rendered when the store is ready. */
// eslint-disable-next-line react/only-export-components
export function useData(): Bootstrap {
  const { state } = useStore()
  if (state.status !== 'ready') throw new Error('Data is not loaded yet')
  return state.data
}
