import type { CardSummary, CardTerms } from './creditCard.ts'
export type { CardSummary, CardTerms } from './creditCard.ts'

// JSON shapes exchanged between the browser and the Finance server.
// Amounts are integer poisha; dates are YYYY-MM-DD; months are YYYY-MM.

export type Kind = 'income' | 'expense'
export type AccountKind = 'cash' | 'bank' | 'mobile_wallet' | 'credit_card' | 'other'
export const ACCOUNT_KINDS: AccountKind[] = ['cash', 'bank', 'mobile_wallet', 'credit_card', 'other']

export type User = { id: string; email: string; displayName: string | null; role: 'owner' | 'member' }

export type Settings = {
  timeZone: string
  lastAccountId: string | null
  savingsBufferPoisha: number | null
  notificationsEnabled: boolean
  billRemindersEnabled: boolean
  budgetAlertsEnabled: boolean
  recurringReviewEnabled: boolean
  /** "HH:MM" local time, or null for no quiet hours. */
  quietHoursStart: string | null
  quietHoursEnd: string | null
}

/** Card terms are null on accounts that aren't credit cards. */
export type Account = CardTerms & {
  id: string
  name: string
  kind: AccountKind
  openingBalancePoisha: number
  balancePoisha: number
  /** The bank won't let the balance go below this. 0 when there's no minimum. */
  minimumBalancePoisha: number
  /** Can't be cashed out; only pays where it's accepted (loyalty points, merchant-only wallets). */
  isRestricted: boolean
  /** Where a restricted balance can be used. */
  restrictionNote: string | null
  isArchived: boolean
}

export type AccountInput = Partial<CardTerms> & {
  name: string
  kind: AccountKind
  openingBalancePoisha?: number
  minimumBalancePoisha?: number
  isRestricted?: boolean
  restrictionNote?: string | null
  isArchived?: boolean
}

export type Category = {
  id: string
  name: string
  kind: Kind
  color: string
  isArchived: boolean
  /** Uses in the last 90 days, for ordering quick-pick chips. */
  recentUses: number
}

export type Transaction = {
  id: string
  kind: Kind
  amountPoisha: number
  occurredOn: string
  accountId: string | null
  categoryId: string | null
  merchant: string | null
  note: string | null
  recurringRuleId: string | null
  createdAt: string
  updatedAt: string
}

export type TransactionInput = {
  kind: Kind
  amountPoisha: number
  occurredOn: string
  accountId: string
  categoryId: string
  merchant?: string | null
  note?: string | null
}

/** Money moved between two of the user's accounts: neither income nor spending. */
export type Transfer = {
  id: string
  fromAccountId: string
  toAccountId: string
  amountPoisha: number
  occurredOn: string
  note: string | null
  createdAt: string
  updatedAt: string
}

export type TransferInput = {
  fromAccountId: string
  toAccountId: string
  amountPoisha: number
  occurredOn: string
  note?: string | null
}

export type AccountBalance = { id: string; balancePoisha: number }

/** A transfer write changes only the balances of the accounts on either side. */
export type TransferResult = { transfer: Transfer; accounts: AccountBalance[]; cards: CardSummary[]; replayed?: boolean }
export type TransferDeleteResult = { id: string; accounts: AccountBalance[]; cards: CardSummary[] }
export type AccountResult = { account: Account; cards: CardSummary[] }
export type TransferPage = { transfers: Transfer[]; nextCursor: string | null }

export type MonthTotals = { month: string; incomePoisha: number; spendingPoisha: number; expenseCount: number }
export type CategoryMonth = { month: string; categoryId: string; spentPoisha: number; budgetPoisha: number | null }

/** What a transaction write changed, so the client can patch its view without reloading. */
export type Affected = {
  months: MonthTotals[]
  accounts: AccountBalance[]
  categoryMonths: CategoryMonth[]
  /** Card figures for any credit card the write touched. */
  cards: CardSummary[]
}

export type TransactionResult = { transaction: Transaction; affected: Affected; replayed?: boolean }
export type DeleteResult = { id: string; affected: Affected }

export type Bootstrap = {
  user: User
  settings: Settings
  today: string
  accounts: Account[]
  categories: Category[]
  recent: Transaction[]
  recentTransfers: Transfer[]
  month: MonthTotals
  categoryMonths: CategoryMonth[]
  cards: CardSummary[]
  /** Ids of tips the owner chose to hide. */
  dismissedTips: string[]
  dueReviewCount: number
  /**
   * Where this user manages people, if anywhere: '/api/admin' for the owner of a copy
   * with members, '/api/remote-admin' when this copy manages another copy's members.
   */
  peopleAdmin: PeopleAdminBase | null
  /** Members can delete their own account; the owner can't. */
  canDeleteAccount: boolean
}

export type PeopleAdminBase = '/api/admin' | '/api/remote-admin'

// ---- People (copies with members) ---------------------------------------------

export type Person = { id: string; email: string; displayName: string | null; role: 'owner' | 'member'; createdAt: string; lastSeenAt: string | null }
/** A pending invitation or password-reset link. The token itself is never listed. */
export type PersonLink = { id: string; purpose: 'invite' | 'reset'; email: string; displayName: string | null; createdAt: string; expiresAt: string }
export type PeopleList = { people: Person[]; links: PersonLink[] }
/** Returned once when a link is created: the URL to send to the person. */
export type CreatedLink = { link: PersonLink; url: string }
/** What a `/join` link is for, shown before the person sets a password. */
export type LinkInfo = { purpose: 'invite' | 'reset'; email: string; displayName: string | null; expiresAt: string }

export type TransactionPage = { transactions: Transaction[]; nextCursor: string | null }

export type MonthInsights = {
  month: string
  totals: MonthTotals
  categoryMonths: CategoryMonth[]
  daily: { day: number; spendingPoisha: number }[]
}

export type PushStatus = { publicKey: string | null; subscriptions: number }
export type PushDevice = { subscribed: boolean }

export type ApiError = { error: string; message: string }

// ---- Chat (a managed copy's members and the managing copy's owner) ---------------

/** `body` is the start of the answered message, or null when that message was deleted. */
export type ChatQuote = { id: number; mine: boolean; body: string | null }
export type ChatReaction = { emoji: string; count: number; mine: boolean }
export type ChatMessage = { id: number; mine: boolean; body: string; createdAt: string; editedAt: string | null; replyTo: ChatQuote | null; reactions: ChatReaction[] }
/** One per member; its id is the member's user id. `name` is null for the member, who has only one. */
export type ChatThread = { id: string; name: string | null; lastMessage: ChatMessage | null; unread: number }
export type ChatThreads = { side: 'member' | 'manager'; threads: ChatThread[] }
export type ChatPage = {
  /** Names this content. Sent back as `known`, it saves sending the same messages again. */
  version: string
  /** The newest messages, oldest first; null when they are the `known` ones. */
  messages: ChatMessage[] | null
  hasEarlier: boolean
  /** How far you, and the other person, have read. */
  readId: number
  seenId: number
  typing: boolean
}
export type ChatSent = { id: number }
