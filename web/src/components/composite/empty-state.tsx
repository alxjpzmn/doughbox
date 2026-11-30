import { EmptyState as EmptyNotice } from '@doughbox/design-system'
import useAuth from '@/hooks/useAuth'

export enum EmptyStateVariants {
  Default,
  WithCliInstructionImport,
  WithCliInstructionImportTrades,
  WithCliInstructionPerformance,
  WithCliInstructionTaxation,
}

interface EmptyStateProps { variant?: EmptyStateVariants, docker?: boolean }

const command = (docker: boolean, username: string, rest: string) =>
  `${docker ? 'docker container exec -it container_name ' : ''}./doughbox --user ${username} ${rest}`

const EmptyState = ({ variant = EmptyStateVariants.Default, docker = false }: EmptyStateProps) => {
  const username = useAuth().auth?.user?.username ?? 'your-username'
  const copy = {
    [EmptyStateVariants.Default]: {
      text: 'No events found. Try changing your filter or import events.',
      cli: null,
    },
    [EmptyStateVariants.WithCliInstructionImport]: {
      text: "You haven't imported any events (e.g. trades, dividends) yet. Please run:",
      cli: command(docker, username, 'import folder-with-your-brokerage-statements'),
    },
    [EmptyStateVariants.WithCliInstructionImportTrades]: {
      text: "You haven't imported any trades yet. Please run:",
      cli: command(docker, username, 'import folder-with-your-brokerage-statements'),
    },
    [EmptyStateVariants.WithCliInstructionPerformance]: {
      text: "You haven't run a performance calculation yet. Please run:",
      cli: command(docker, username, 'performance'),
    },
    [EmptyStateVariants.WithCliInstructionTaxation]: {
      text: "You haven't run a taxation calculation yet. Please run:",
      cli: command(docker, username, 'taxation'),
    },
  }[variant]

  return (
    <EmptyNotice title="No data yet" action={copy.cli && (
      <code className="block max-w-full rounded-md bg-muted px-3 py-2 break-all">
        {copy.cli}
      </code>
    )}>
      {copy.text}
    </EmptyNotice>
  )
}

export default EmptyState
