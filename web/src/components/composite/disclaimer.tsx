import { Card, Heading } from '@doughbox/design-system'

export const Disclaimer = () => {
  return (
    <Card className="mt-6 space-y-2">
      <Heading>Disclaimer</Heading>
      <p className="text-sm text-muted-foreground">
        Doughbox is <a href="https://github.com/alxjpzmn/doughbox" target="_blank" className="underline">open source software</a> under the <a href="https://github.com/alxjpzmn/doughbox/blob/main/LICENSE" className="underline" target="_blank">MIT license</a>. It comes without any warranty or responsibility taken for the accuracy or completeness of the data shown.
      </p>
    </Card>
  )
}
