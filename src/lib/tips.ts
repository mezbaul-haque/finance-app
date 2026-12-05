import type { Bootstrap } from './api-types.ts'
import { budgetState } from './monthlyInsights.ts'

// Tips are short quotations from published guidance, shown when your own records
// make them relevant. Every quote is copied word for word from its source and was
// checked against the page on the date given; the Bangla is a translation, marked
// as one. Add a tip only with a source you have read. Don't paraphrase into the quote.

export type TipSource = {
  publisher: string
  /** The page's own title. */
  title: string
  url: string
  /** When the quote was last checked against the page (YYYY-MM-DD). */
  checkedOn: string
}

export type Tip = {
  id: string
  /** Verbatim from the source, in the source's language. */
  quote: string
  /** A translation of the quote, reviewed by a Bangla speaker before it ships. */
  quoteBn: string
  source: TipSource
}

export type TipReason = 'card_statement_due' | 'no_savings_buffer' | 'over_budget' | 'general'

const CFPB_MINIMUM: TipSource = {
  publisher: 'Consumer Financial Protection Bureau (United States)',
  title: 'A box on my credit card bill says that I will pay off the balance in three years if I pay a certain amount. What does that mean?',
  url: 'https://www.consumerfinance.gov/ask-cfpb/what-is-the-minimum-payment-on-a-credit-card-en-36/',
  checkedOn: '2026-12-06',
}
const CFPB_EMERGENCY: TipSource = {
  publisher: 'Consumer Financial Protection Bureau (United States)',
  title: 'An essential guide to building an emergency fund',
  url: 'https://www.consumerfinance.gov/start-small-save-up/start-saving/an-essential-guide-to-building-an-emergency-fund/',
  checkedOn: '2026-12-06',
}
const SBAC: TipSource = {
  publisher: 'SBAC Bank PLC (Bangladesh)',
  title: 'Financial Literacy - SBAC Bank PLC',
  url: 'https://www.sbacbank.com/financial-literacy',
  checkedOn: '2026-12-06',
}

export const TIPS: Record<TipReason, Tip[]> = {
  card_statement_due: [
    {
      id: 'cfpb-minimum-interest',
      quote: 'However, the more you pay each month, the less interest you will pay over time.',
      quoteBn: 'তবে প্রতি মাসে যত বেশি পরিশোধ করবেন, সময়ের সঙ্গে তত কম সুদ দেবেন।',
      source: CFPB_MINIMUM,
    },
    {
      id: 'cfpb-minimum-years',
      quote: 'If you make only the minimum payment, it could take years to pay off your credit card.',
      quoteBn: 'শুধু ন্যূনতম পরিশোধ করলে ক্রেডিট কার্ডের দেনা শোধ করতে কয়েক বছর লেগে যেতে পারে।',
      source: CFPB_MINIMUM,
    },
  ],
  no_savings_buffer: [
    {
      id: 'cfpb-emergency-fund',
      quote: 'An emergency fund is a cash reserve that’s specifically set aside for unplanned expenses or financial emergencies.',
      quoteBn: 'জরুরি তহবিল হলো অপরিকল্পিত খরচ বা আর্থিক বিপদের জন্য আলাদা করে রাখা নগদ সঞ্চয়।',
      source: CFPB_EMERGENCY,
    },
    {
      id: 'cfpb-specific-goal',
      quote: 'Having a specific goal for your savings can help you stay motivated.',
      quoteBn: 'সঞ্চয়ের একটি নির্দিষ্ট লক্ষ্য থাকলে আগ্রহ ধরে রাখা সহজ হয়।',
      source: CFPB_EMERGENCY,
    },
  ],
  over_budget: [
    {
      id: 'sbac-practical-budget',
      quote: 'Learn how to create a practical budget, cut unnecessary expenses, and build an emergency fund for unexpected life events.',
      quoteBn: 'কীভাবে বাস্তবসম্মত বাজেট করতে হয়, অপ্রয়োজনীয় খরচ কমাতে হয় এবং জীবনের অপ্রত্যাশিত ঘটনার জন্য জরুরি তহবিল গড়তে হয়, তা শিখুন।',
      source: SBAC,
    },
  ],
  general: [
    {
      id: 'cfpb-save-automatically',
      quote: 'Saving automatically is one of the easiest ways to make your savings consistent so you start to see it build over time.',
      quoteBn: 'স্বয়ংক্রিয়ভাবে সঞ্চয় করা নিয়মিত সঞ্চয়ের সবচেয়ে সহজ উপায়গুলোর একটি, এতে সময়ের সঙ্গে সঞ্চয় বাড়তে দেখবেন।',
      source: CFPB_EMERGENCY,
    },
    {
      id: 'cfpb-consistent',
      quote: 'Building a savings of any size is easier when you’re able to consistently put money away.',
      quoteBn: 'নিয়মিত টাকা সরিয়ে রাখতে পারলে যেকোনো পরিমাণ সঞ্চয় গড়া সহজ হয়।',
      source: CFPB_EMERGENCY,
    },
  ],
}

/** Why each kind of tip is showing, in the person's own terms. */
export const REASON_TEXT: Record<TipReason, string> = {
  card_statement_due: 'Shown because a credit card statement is waiting to be paid.',
  no_savings_buffer: 'Shown because you haven’t set a savings buffer yet.',
  over_budget: 'Shown because a category is over its budget this month.',
  general: 'A general saving tip.',
}

export type PickedTip = { tip: Tip; reason: TipReason }

/**
 * The most relevant tip that hasn't been dismissed: situations in your records
 * come first, then general tips. Rotates by day so it doesn't always show the same one.
 */
export function pickTip(data: Pick<Bootstrap, 'cards' | 'settings' | 'categoryMonths' | 'today'>, dismissed: string[]): PickedTip | null {
  const reasons: TipReason[] = []
  if (data.cards.some(card => card.statement && (card.statement.status === 'due' || card.statement.status === 'overdue'))) reasons.push('card_statement_due')
  if (data.settings.savingsBufferPoisha === null) reasons.push('no_savings_buffer')
  if (data.categoryMonths.some(row => budgetState(row.spentPoisha, row.budgetPoisha) === 'over')) reasons.push('over_budget')
  reasons.push('general')
  const day = Number(data.today.slice(8, 10))
  for (const reason of reasons) {
    const open = TIPS[reason].filter(tip => !dismissed.includes(tip.id))
    if (open.length) return { tip: open[day % open.length], reason }
  }
  return null
}
