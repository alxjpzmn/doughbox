import { InvestmentActivityChart as DesignInvestmentActivityChart, type ChartValue } from "@doughbox/design-system"
import useSWR from "swr"
import { BASE_URL, fetcher } from "@/lib/http"
import { formatCurrency } from "@/lib/utils"
import { MonthlyInvestmentActivity } from "@/types/core"

const monthFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

function chartAmount(amount: string): ChartValue {
  const plot = parseFloat(amount)
  return Number.isFinite(plot) ? { plot, display: formatCurrency(amount) } : null
}

const InvestmentActivityChart = ({ startDate }: { startDate: string }) => {
  const { data, isLoading, error } = useSWR<MonthlyInvestmentActivity[]>(
    `${BASE_URL}/timeline/investment-activity?start_date=${startDate}`,
    fetcher,
  )
  if (!isLoading && !error && !data?.length) return null

  const periods = data?.map(item => ({
    id: item.month,
    label: monthFormat.format(new Date(`${item.month}-01T00:00:00Z`)),
    purchases: chartAmount(item.net_purchases_eur),
    cashAdded: chartAmount(item.net_cash_added_eur),
    income: chartAmount(item.dividends_interest_eur),
  })) ?? []

  return (
    <div className="mb-6 min-w-0">
      <DesignInvestmentActivityChart
        unit="EUR"
        description="Monthly net purchases, net cash added, and gross dividends & interest before withholding tax."
        periods={periods}
        state={isLoading ? "loading" : error ? "error" : "ready"}
        stateMessage={error ? "Investment activity could not be loaded." : undefined}
      />
    </div>
  )
}

export default InvestmentActivityChart
