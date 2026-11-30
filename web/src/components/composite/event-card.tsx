import { Card, Divider, InvestmentEvent, Receipt, Skeleton, StatusBadge } from "@doughbox/design-system";
import { ArrowDownLeftIcon, ArrowUpRightIcon, ScalesIcon, ScrollIcon } from "@phosphor-icons/react";
import { formatCurrency, formatDate } from "@/lib/utils";
import { EventType, TradeDirection, type PortfolioEvent } from "@/types/core";

interface TimelineCardProps {
  timelineEvent: PortfolioEvent;
}

function importAttribution(event: PortfolioEvent) {
  if (event.import_source === "trading212_api") {
    const importedAt = event.imported_at ? new Date(event.imported_at).toLocaleString() : "time unavailable";
    return `Auto-imported · Trading 212 API · ${importedAt}`;
  }
  if (event.import_source === "statement_csv") return "CSV import";
}

function eventReceipt(event: PortfolioEvent) {
  return {
    time: formatDate(new Date(event.date)),
    source: importAttribution(event),
    taxExcluded: !event.tax_supported,
  };
}

function currencyFlow(event: PortfolioEvent) {
  return `${formatCurrency(event.units, event.currency)} → ${formatCurrency(event.total, event.total_currency)}`;
}

function ReceiptAttribution({ timelineEvent }: TimelineCardProps) {
  const source = importAttribution(timelineEvent);
  if (!source && timelineEvent.tax_supported) return null;
  return <>
    {!timelineEvent.tax_supported && <StatusBadge>Tax excluded</StatusBadge>}
    {source && <span className="ds-muted text-xs">{source}</span>}
  </>;
}

const SkeletonCard = () => (
  <Card aria-hidden="true" className="space-y-3">
    <Skeleton className="h-6 w-1/4" />
    <Skeleton className="w-1/2" />
    <Skeleton className="h-6 w-3/4" />
    <Divider />
    <Skeleton className="w-1/3" />
  </Card>
);

const TradeCard = ({ timelineEvent }: TimelineCardProps) => {
  const event = timelineEvent;
  const instrument = event.name ?? event.identifier;
  const amount = `${event.units}${event.unit_label ? ` ${event.unit_label}` : ""} @ ${formatCurrency(event.price_unit, event.currency)} → ${formatCurrency(event.total, event.total_currency)}`;
  if (!event.direction) {
    return <Receipt title={instrument ? `Trade · ${instrument}` : "Trade"} time={formatDate(new Date(event.date))}
      amount={amount} attribution={<ReceiptAttribution timelineEvent={event} />} />;
  }
  return <InvestmentEvent {...eventReceipt(event)} kind={event.direction === TradeDirection.Buy ? "buy" : "sell"}
    instrument={instrument} amount={amount} />;
};

const InterestCard = ({ timelineEvent }: TimelineCardProps) => {
  const event = timelineEvent;
  const instrument = event.name ?? (
    event.event_type === EventType.ShareInterest ? "Share Lending Interest"
      : event.event_type === EventType.PrivateDebtInterest ? "Private debt interest" : "Cash Interest"
  );
  return <InvestmentEvent {...eventReceipt(event)} kind="interest" instrument={instrument} amount={currencyFlow(event)} />;
};

const DividendCard = ({ timelineEvent }: TimelineCardProps) => {
  const event = timelineEvent;
  if (event.event_type === EventType.DividendAequivalent) {
    const instrument = [event.identifier, "Aequivalent"].filter(Boolean).join(", ");
    return <Receipt title={`Dividend · ${instrument}`} icon={<ScrollIcon size={16} />} amount={currencyFlow(event)}
      time={formatDate(new Date(event.date))} comment="OeKB fund report event, not a cash dividend."
      attribution={<ReceiptAttribution timelineEvent={event} />} />;
  }
  return <InvestmentEvent {...eventReceipt(event)} kind="dividend" instrument={event.identifier} amount={currencyFlow(event)} />;
};

const FxCard = ({ timelineEvent }: TimelineCardProps) => {
  const event = timelineEvent;
  const from = event.identifier?.slice(0, 3);
  const to = event.identifier?.slice(3, 6);
  const amount = `${formatCurrency(event.units, from)} @ ${formatCurrency(event.price_unit, to)} → ${formatCurrency(event.total, to)}`;
  return <InvestmentEvent {...eventReceipt(event)} kind="fx" instrument={event.identifier} amount={amount} />;
};

const balanceExplanation = "Absolute balance · opening baseline or unexplained balance adjustment, not investment income";

const AssetActivityCard = ({ timelineEvent }: TimelineCardProps) => {
  const event = timelineEvent;
  const instrument = event.name ?? "Custom asset";
  switch (event.event_type) {
    case EventType.Valuation: {
      const amount = `${formatCurrency(event.price_unit, event.currency)}${event.unit_label ? ` per ${event.unit_label}` : ""} → ${formatCurrency(event.total, event.total_currency)}`;
      return <InvestmentEvent {...eventReceipt(event)} kind="valuation" instrument={instrument} amount={amount}
        source={importAttribution(event) ?? "Manual"} />;
    }
    case EventType.BalanceReconciliation:
      return <InvestmentEvent {...eventReceipt(event)} kind="balance" instrument={instrument}
        amount={currencyFlow(event)} comment={balanceExplanation} />;
    case EventType.Deposit:
      return <InvestmentEvent {...eventReceipt(event)} kind="deposit" instrument={instrument} amount={currencyFlow(event)} />;
    case EventType.OpeningBalance:
    case EventType.Withdrawal:
    case EventType.PrincipalAdvance:
    case EventType.PrincipalRepayment: {
      const activity = {
        [EventType.OpeningBalance]: { label: "Opening balance", icon: <ScalesIcon size={16} />, direction: undefined },
        [EventType.Withdrawal]: { label: "Withdrawal", icon: <ArrowUpRightIcon size={16} />, direction: "outgoing" },
        [EventType.PrincipalAdvance]: { label: "Principal advance", icon: <ArrowDownLeftIcon size={16} />, direction: undefined },
        [EventType.PrincipalRepayment]: { label: "Principal repayment", icon: <ArrowUpRightIcon size={16} />, direction: undefined },
      } as const;
      const { label, icon, direction } = activity[event.event_type];
      return <Receipt title={`${label} · ${instrument}`} icon={icon} direction={direction} amount={currencyFlow(event)}
        time={formatDate(new Date(event.date))} comment={event.event_type === EventType.OpeningBalance ? balanceExplanation : undefined}
        attribution={<ReceiptAttribution timelineEvent={event} />} />;
    }
    default:
      return null;
  }
};

export { SkeletonCard, TradeCard, InterestCard, DividendCard, FxCard, AssetActivityCard };
