import React from "react"
import { Amount, Button } from "@doughbox/design-system"
import { cn } from "@/lib/utils"

type Bar<T> = T & {
  key?: string
  href?: string
  value: number
  name: string
}

interface BarListProps<T = unknown>
  extends React.HTMLAttributes<HTMLDivElement> {
  data: Bar<T>[]
  valueFormatter?: (value: number) => string
  showAnimation?: boolean
  onValueChange?: (payload: Bar<T>) => void
  sortOrder?: "ascending" | "descending" | "none"
}

function BarListInner<T>(
  {
    data = [],
    valueFormatter = (value) => value.toString(),
    showAnimation = false,
    onValueChange,
    sortOrder = "descending",
    className,
    ...props
  }: BarListProps<T>,
  forwardedRef: React.ForwardedRef<HTMLDivElement>,
) {
  const sortedData = React.useMemo(() => {
    if (sortOrder === "none") {
      return data
    }
    return [...data].sort((a, b) => {
      return sortOrder === "ascending" ? a.value - b.value : b.value - a.value
    })
  }, [data, sortOrder])

  const maxValue = React.useMemo(() => sortedData.reduce((max, item) => Math.max(max, item.value), 0), [sortedData])

  return (
    <div ref={forwardedRef} className={className} {...props}>
      <ul className="grid gap-3">
        {sortedData.map((item) => {
          const formattedValue = valueFormatter(item.value)
          const width = item.value === 0 ? 0 : Math.max((item.value / maxValue) * 100, 2)
          return (
            <li key={item.key ?? item.name} className="grid gap-1.5 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                {item.href ? (
                  <a href={item.href} className="min-w-0 break-words hover:underline" target="_blank" rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}>
                    {item.name}
                  </a>
                ) : onValueChange ? (
                  <Button tone="secondary" variant="plain" size="sm" onClick={() => onValueChange(item)}>{item.name}</Button>
                ) : (
                  <span className="min-w-0 break-words">{item.name}</span>
                )}
                {item.href && onValueChange ? (
                  <Button tone="secondary" variant="plain" size="sm" aria-label={`Select ${item.name}`} onClick={() => onValueChange(item)}>
                    <Amount value={formattedValue} />
                  </Button>
                ) : (
                  <Amount className="ds-muted shrink-0" value={formattedValue} />
                )}
              </div>
              <div aria-hidden="true" className="h-2 rounded-full bg-[var(--ds-background-tertiary)]">
                <div
                  className={cn("h-full rounded-full bg-[var(--ds-chart-day-to-day)]", showAnimation && "motion-safe:transition-[width] motion-safe:duration-800")}
                  style={{ width: `${width}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

BarListInner.displayName = "BarList"

const BarList = React.forwardRef(BarListInner) as <T>(
  p: BarListProps<T> & { ref?: React.ForwardedRef<HTMLDivElement> },
) => ReturnType<typeof BarListInner>

export { BarList, type BarListProps }
