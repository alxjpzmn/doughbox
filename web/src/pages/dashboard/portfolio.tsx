import useSwr from 'swr';
import { Amount, Card, Divider, Heading, InlineAlert, Percentage, PortfolioMetric, Skeleton, StatusBadge } from '@doughbox/design-system';
import type { PortfolioOverview } from '@/types/core';
import EmptyState, { EmptyStateVariants } from '@/components/composite/empty-state';
import { Disclaimer } from '@/components/composite/disclaimer';
import { BarList } from '@/components/composite/bar-list';
import { BASE_URL, fetcher } from '@/lib/http';
import { formatCurrency, formatRelativeAmount } from '@/lib/utils';
import { ArrowUpIcon, ArrowDownIcon, MinusIcon } from '@phosphor-icons/react';

const Portfolio = () => {
  const { data, isLoading, error } = useSwr<PortfolioOverview>(`${BASE_URL}/portfolio`, fetcher, { refreshInterval: 60_000 });

  const unpricedPositions = data?.positions.filter((position) => position.value == null) ?? [];
  const partialValue = data && (data.security_history_gaps.length > 0 || !data.valuation_complete || unpricedPositions.length > 0);
  const absoluteReturn = data ? parseFloat(data.total_return_abs) : 0;
  const DirectionIcon = absoluteReturn > 0 ? ArrowUpIcon : absoluteReturn < 0 ? ArrowDownIcon : MinusIcon;
  const returnColor = absoluteReturn > 0 ? 'text-[color:var(--ds-text-success)]' : absoluteReturn < 0 ? 'text-[color:var(--ds-text-danger)]' : 'ds-muted';

  return (
    <div className="grid gap-6">
      {error && error.details?.events_present === false && <EmptyState variant={EmptyStateVariants.WithCliInstructionImportTrades} docker={error.details?.in_docker} />}
      {error && error.details?.events_present !== false && <InlineAlert tone="danger" live="assertive" title="Portfolio could not be loaded." />}
      {isLoading ? (
        <>
          <Card className="grid gap-3" aria-busy="true" aria-label="Loading portfolio value">
            <Skeleton className="h-4 w-44 max-w-full" />
            <Skeleton className="h-7 w-36 max-w-full" />
          </Card>
          <Card className="grid gap-3" aria-busy="true" aria-label="Loading holdings">
            <Skeleton className="h-6 w-32 max-w-full" />
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </Card>
        </>
      ) : data && (
        <>
          <PortfolioMetric
            label={partialValue ? 'Partial Portfolio Value' : 'Current Portfolio Value'}
            result={{ state: partialValue ? 'partial' : 'complete', value: formatCurrency(parseFloat(data.total_value)) }}
          />
          <Card className="grid gap-3">
            {data.valuation_complete ? (
              <div className="ds-muted flex items-center gap-2">
                <DirectionIcon size={16} className={returnColor} aria-hidden="true" />
                <p>
                  {data.returns_incomplete ? 'Known P&L: ' : 'P&L: '}
                  <Amount value={formatCurrency(absoluteReturn)} />
                  {!data.returns_incomplete && <> (<Percentage value={formatRelativeAmount(parseFloat(data.total_return_rel))} />)</>}
                </p>
              </div>
            ) : (
              <InlineAlert tone="warning" title="Returns unavailable">
                <p>Excludes holdings without a usable price: {data.unpriced_isins.join(', ')}. Returns are unavailable until all securities are priced.</p>
              </InlineAlert>
            )}
            <p className="ds-muted text-sm">
              P&amp;L includes trading gains after fees, recorded gross EUR security dividends, and recorded cash/debt interest, including unlinked interest once for the full portfolio. Recorded income: <Amount value={formatCurrency(Number(data.income))} />, before withholding tax; no projected income or deemed distributions. Percentage uses cumulative gross EUR purchase spend or contributions, not current cost basis.
            </p>
            {data.security_history_gaps.length > 0 && (
              <InlineAlert tone="warning" live="assertive" title="Incomplete security acquisition history">
                <p>Trading P&amp;L for the affected instruments is unavailable and excluded from Known P&amp;L; recorded income remains included. Holdings reflect recorded trades and may also be incomplete. Import or reconcile the missing acquisitions or transfers. Performance snapshots remain blocked until the history is complete.</p>
                <ul className="mt-2 grid gap-2">
                  {data.security_history_gaps.map((gap) => (
                    <li key={`${gap.broker}/${gap.isin}/${gap.date}`}>
                      <strong>{gap.isin} · {gap.broker}</strong>
                      <p>{new Date(gap.date).toLocaleString()}: sold {gap.sold_units} split-adjusted shares; recorded inventory {gap.available_units}.</p>
                    </li>
                  ))}
                </ul>
              </InlineAlert>
            )}
            {data.unpriced_assets > 0 && (
              <InlineAlert tone="warning" title="Incomplete custom asset data">
                <p>{data.unpriced_assets} custom {data.unpriced_assets === 1 ? 'asset has' : 'assets have'} incomplete valuation or cost data. Portfolio value and return figures include known values only.</p>
              </InlineAlert>
            )}
          </Card>

          {data.positions.length > 0 && (
            <Card className="grid gap-4">
              <Heading>Holdings</Heading>
              {data.positions.length > unpricedPositions.length && (
                <BarList
                  data={data.positions.flatMap((position) => position.value == null ? [] : [{
                    key: position.asset_id,
                    name: `${position.share != null ? `${position.share}% · ` : ''}${position.name}`,
                    value: parseFloat(position.value),
                    href: position.asset_class === 'Security' && position.isin
                      ? `https://duckduckgo.com/?q=${position.isin}`
                      : undefined,
                  }])}
                  valueFormatter={formatCurrency}
                />
              )}
              {unpricedPositions.length > 0 && (
                <>
                  {data.positions.length > unpricedPositions.length && <Divider />}
                  <Heading level={3}>Unpriced</Heading>
                  <ul className="grid gap-2">
                    {unpricedPositions.map((position) => (
                      <li key={position.asset_id} className="flex items-center justify-between gap-3 rounded-[var(--ds-radius-rounded)] bg-[var(--ds-surface-inset)] px-3 py-2">
                        <div className="min-w-0">
                          <p>{position.name}</p>
                          <p className="ds-muted text-sm"><Amount value={position.units} /> {position.unit_label}</p>
                        </div>
                        <StatusBadge tone="unknown">Unpriced</StatusBadge>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}
          <Disclaimer />
        </>
      )}
    </div>
  );
};

export default Portfolio;
