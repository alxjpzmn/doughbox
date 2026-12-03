import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { CSSProperties } from "react";
import { ArrowDownLeftIcon, ArrowUpRightIcon } from "@phosphor-icons/react";
import catalog from "../design/catalog.json";
import {
  Amount,
  Button,
  Card,
  Divider,
  EmptyState,
  Heading,
  Percentage,
  Receipt,
  RelativeDate,
  ScrollArea,
  Tabs,
} from "../src/index.js";

const meta = {
  title: "Foundations/Theme and type",
  component: Heading,
} satisfies Meta<typeof Heading>;
export default meta;
type Story = StoryObj;

export const Roles: Story = {
  render: () => (
    <div className="story-stack">
      <Heading level={1}>Finance, in one place</Heading>
      <p className="story-caption">
        Use semantic roles rather than raw colors in components. Switch Light,
        Dark or System from the toolbar.
      </p>
      <div className="story-grid">
        {[
          "background-secondary",
          "background",
          "surface-inset",
          "background-tertiary",
          "input",
          "surface-disabled",
        ].map((role) => (
          <Card
            key={role}
            style={{
              backgroundColor: `var(--ds-${role})`,
              border: "1px solid var(--ds-border-muted)",
            }}
          >
            {role}
          </Card>
        ))}
      </div>
      <Divider />
      <ScrollArea label="Formatted value examples">
        <div className="story-row">
          <Amount value="€0.00" />
          <Amount value="−€1,200.45" />
          <Percentage value="−3.25%" />
          <RelativeDate dateTime="2026-11-17T10:00:00Z">
            2 days ago
          </RelativeDate>
        </div>
      </ScrollArea>
    </div>
  ),
};

function RecurringPalette() {
  const [open, setOpen] = useState(true);
  const groups = [
    {
      name: "Incoming",
      direction: "incoming",
      total: "€3,000.00",
      rows: [["Salary", "€3,000.00", "100%"]],
    },
    {
      name: "Outgoing",
      direction: "outgoing",
      total: "€750.00",
      rows: [
        ["Housing", "€600.00", "100%"],
        ["Transit", "€150.00", "25%"],
      ],
    },
  ];
  return (
    <div className="story-stack">
      <div>
        <p className="ds-month-total">
          <Amount value="€2,250.00" />
        </p>
        <p className="ds-muted">Disposable income</p>
      </div>
      <div>
        <Button
          className="story-ledger-disclosure"
          variant="plain"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide" : "Show"} breakdown
        </Button>
      </div>
      {groups.map((g) => (
        <Card key={g.name}>
          <div className="story-ledger-heading">
            <Heading
              level={3}
              className="ds-direction"
              data-direction={g.direction}
            >
              {g.direction === "incoming" ? (
                <ArrowDownLeftIcon size={18} aria-hidden="true" />
              ) : (
                <ArrowUpRightIcon size={18} aria-hidden="true" />
              )}
              {g.name}
            </Heading>
            <Amount value={g.total} className="ds-muted" />
          </div>
          {open && (
            <dl className="story-ledger-rows">
              {g.rows.map(([label, amount, share]) => (
                <div key={label} style={{ "--share": share } as CSSProperties}>
                  <dt>{label}</dt>
                  <dd>
                    <Amount value={amount} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ))}
    </div>
  );
}
export const DarkLedger: Story = {
  globals: { theme: "dark" },
  render: () => (
    <div className="story-stack">
      <Tabs
        label="Ledger sections"
        defaultValue="recurring"
        items={[
          {
            id: "history",
            label: "History",
            content: (
              <Receipt title="Market" amount="€24.00" direction="outgoing" />
            ),
          },
          {
            id: "recurring",
            label: "Recurring",
            content: <RecurringPalette />,
          },
          {
            id: "drafts",
            label: "Drafts",
            content: (
              <EmptyState title="No drafts">
                Saved drafts appear here.
              </EmptyState>
            ),
          },
        ]}
      />
    </div>
  ),
};

export const TypefaceStack: Story = {
  render: () => (
    <div className="story-stack">
      <Heading level={1}>Typography</Heading>
      <p className="ds-muted">Three type roles, each with a different job.</p>
      <Card>
        <Heading level={3}>Inter · Interface</Heading>
        <p>
          Use for navigation, controls and financial data. Numbers align without
          switching to a code face.
        </p>
        <p>
          <Amount value="€1,524.16" /> · <Amount value="−€1,108.24" /> ·{" "}
          <Percentage value="+4.23%" />
        </p>
        <p>
          <strong>Posted</strong> · <em>Pending confirmation</em>
        </p>
      </Card>
      <Card className="ds-prose">
        <Heading level={3}>Newsreader · Editorial</Heading>
        <p>
          <em>What changed this month?</em>
        </p>
        <p className="story-caption">Italic emphasis in explanatory prose.</p>
      </Card>
      <Card>
        <Heading level={3}>System mono · Code</Heading>
        <p>
          <code>pnpm storybook</code>
        </p>
        <p className="story-caption">
          SF Mono when installed, with local monospace fallbacks.
        </p>
      </Card>
    </div>
  ),
};

const specimens = [
  ["total", "Monthly total", "€1,428.60"],
  ["h1", "Page · H1", "Activity"],
  ["h2", "Section · H2", "Account balances"],
  ["h3", "Subsection · H3", "Recent activity"],
  ["h4", "Card · H4", "Main account"],
  ["h5", "Minor heading · H5", "This month"],
  ["h6", "Small heading · H6", "Cash accounts"],
  ["receipt", "Receipt amount", "€24.00"],
  ["body", "Body", "Lunch with friends"],
  ["input", "Field value", "Savings"],
  ["label", "Field label", "Account"],
  ["control-sm", "Default button", "Save draft"],
  ["secondary", "Supporting text", "via Main account"],
  ["caption", "Caption", "18:42"],
] as const;

export const TypeScale: Story = {
  render: () => (
    <div className="story-stack">
      <Heading level={1}>Interface type scale</Heading>
      <p className="ds-muted">
        Size / line height in pixels at the default text setting. Each sample
        uses the same style as the interface.
      </p>
      <dl className="story-scale">
        {specimens.map(([role, name, sample]) => {
          const { size, line } = catalog.typeScale[role];
          return (
            <div key={role}>
              <dt>{name}</dt>
              <dd
                style={{
                  font: `var(--ds-type-${role})`,
                  letterSpacing: `var(--ds-track-${role})`,
                }}
              >
                {role === "receipt" || role === "total" ? (
                  <Amount value={sample} />
                ) : (
                  sample
                )}
              </dd>
              <dd className="story-scale-metrics">
                {size} / {line}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  ),
};
