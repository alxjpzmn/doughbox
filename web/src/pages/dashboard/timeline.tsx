import useSWR from "swr";
import { useState } from "react";
import { format } from "date-fns";
import { Card, DatePicker, EmptyState, Field, InlineAlert } from "@doughbox/design-system";
import {
  AssetActivityCard,
  DividendCard,
  FxCard,
  InterestCard,
  SkeletonCard,
  TradeCard,
} from "@/components/composite/event-card";
import { EventType, type PortfolioEvent } from "@/types/core";
import { Disclaimer } from "@/components/composite/disclaimer";
import { BASE_URL, fetcher } from "@/lib/http";
import InvestmentActivityChart from "@/components/charts/investment-activity-chart";
import { StatementImportsPanel } from "@/components/composite/statement-imports";
import { Trading212SyncSummary } from "@/components/composite/trading212-sync";

export const Timeline = () => {
  const [startDate, setStartDate] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 3);
    return format(date, "yyyy-LL-dd");
  });
  const { data, isLoading, error } = useSWR<PortfolioEvent[]>(
    `${BASE_URL}/timeline?start_date=${startDate}`,
    fetcher,
  );

  return (
    <>
      <Trading212SyncSummary />
      <StatementImportsPanel />
      <Card className="mb-6">
        <div className="max-w-60">
          <Field label="Start Date">
            <DatePicker value={startDate} required calendarLabel="Choose start date"
              onValueChange={(date) => { if (date) setStartDate(date); }} />
          </Field>
        </div>
      </Card>

      <InvestmentActivityChart startDate={startDate} />

      {error ? (
        <div className="mb-6">
          <InlineAlert title="Timeline could not be loaded." tone="danger" live="assertive" />
        </div>
      ) : isLoading ? (
        <div role="status" aria-label="Loading timeline" className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }, (_, index) => <SkeletonCard key={index} />)}
        </div>
      ) : data?.length === 0 ? (
        <EmptyState title="No events found.">Try changing your filter or import events.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data?.map((event) => {
            const key = event.event_id ?? `${event.date}${event.identifier}${event.units}`;
            switch (event.event_type) {
              case EventType.Trade:
                return <TradeCard timelineEvent={event} key={key} />;
              case EventType.CashInterest:
              case EventType.ShareInterest:
              case EventType.PrivateDebtInterest:
                return <InterestCard timelineEvent={event} key={key} />;
              case EventType.Dividend:
              case EventType.DividendAequivalent:
                return <DividendCard timelineEvent={event} key={key} />;
              case EventType.FxConversion:
                return <FxCard timelineEvent={event} key={key} />;
              case EventType.Deposit:
              case EventType.Withdrawal:
              case EventType.PrincipalAdvance:
              case EventType.PrincipalRepayment:
              case EventType.OpeningBalance:
              case EventType.BalanceReconciliation:
              case EventType.Valuation:
                return <AssetActivityCard timelineEvent={event} key={key} />;
              default:
                return null;
            }
          })}
        </div>
      )}
      <Disclaimer />
    </>
  );
};

export default Timeline;
