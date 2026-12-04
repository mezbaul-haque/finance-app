import { useI18n } from '../app/i18n'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Category, MonthInsights } from '../lib/api-types'
import { Card } from './ui'

const taka = (poisha: number) => Math.round(poisha) / 100
const tick = (value: number) => (value >= 100000 ? `${Math.round(value / 1000)}k` : value >= 1000 ? `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(value))

export default function InsightCharts({ insights, names }: { insights: MonthInsights; names: Map<string, Category> }) {
  const { t, language, number, date, money: formatBDT, categoryLabel } = useI18n()
  const tickValue = (value: number) => language === 'bn' ? number(value, { notation: 'compact' }) : tick(value)
  const tooltipValue = (value: unknown) => formatBDT(Math.round(Number(value) * 100))
  const categories = insights.categoryMonths
    .filter(row => row.spentPoisha > 0 || row.budgetPoisha)
    .sort((a, b) => b.spentPoisha - a.spentPoisha)
    .map(row => {
      const category = names.get(row.categoryId)
      return { name: category ? categoryLabel(category) : t('Category'), spent: taka(row.spentPoisha), budget: row.budgetPoisha ? taka(row.budgetPoisha) : 0 }
    })
  const daily = insights.daily.map(day => ({ day: day.day, spending: taka(day.spendingPoisha) }))

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card aria-labelledby="chart-category-title">
        <h2 id="chart-category-title" className="mb-3 font-bold">{t('Category spending vs. budget')}</h2>
        <div style={{ height: Math.max(220, categories.length * 44) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={categories} layout="vertical" margin={{ left: 0, right: 12 }} accessibilityLayer>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#dde3dc" />
              <XAxis type="number" tickFormatter={tickValue} tick={{ fontSize: 12 }} />
              <YAxis type="category" dataKey="name" width={96} tick={{ fontSize: 12 }} />
              <Tooltip formatter={tooltipValue} />
              <Legend />
              <Bar dataKey="spent" name={t('Spent')} fill="#1a5d4d" radius={[0, 4, 4, 0]} />
              <Bar dataKey="budget" name={t('Budget')} fill="#b4ad64" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card aria-labelledby="chart-daily-title">
        <h2 id="chart-daily-title" className="mb-3 font-bold">{t('Daily spending')}</h2>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={daily} margin={{ left: 0, right: 8 }} accessibilityLayer>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dde3dc" />
              <XAxis dataKey="day" tickFormatter={value => number(Number(value))} tick={{ fontSize: 11 }} interval="preserveStartEnd" />
              <YAxis width={44} tickFormatter={tickValue} tick={{ fontSize: 11 }} />
              <Tooltip formatter={tooltipValue} labelFormatter={label => t('Day {day}', { day: Number(label) })} />
              <Bar dataKey="spending" name={t('Spending')} fill="#1a5d4d" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold text-brand">{t('Daily spending as a table')}</summary>
          <div className="mt-2 max-h-64 overflow-y-auto">
            <table className="w-full">
              <thead><tr className="text-left text-muted"><th className="py-1 font-semibold">{t('Day')}</th><th className="py-1 text-right font-semibold">{t('Spending')}</th></tr></thead>
              <tbody>{insights.daily.filter(day => day.spendingPoisha > 0).map(day => (
                <tr key={day.day} className="border-t border-line/60"><td className="py-1">{date(`${insights.month}-${String(day.day).padStart(2, '0')}`)}</td><td className="tabular py-1 text-right">{formatBDT(day.spendingPoisha)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </details>
      </Card>
    </div>
  )
}
