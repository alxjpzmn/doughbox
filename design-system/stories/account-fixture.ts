const categoryLabels = { checking: 'Cash', savings: 'Savings', investment: 'Investments' };
type Category = keyof typeof categoryLabels;
const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const formatBalance = (cents: number) => euros.format(cents / 100);

// Recorded account balances in signed EUR cents, including the brokerage balance in full.
export const accounts = [
  { value: 'main', label: 'Main account', cents: 420_000, categoryRole: 'checking' as const, asOf: '2 days ago' },
  { value: 'savings', label: 'Emergency fund', cents: 720_000, categoryRole: 'savings' as const, asOf: '3 days ago' },
  { value: 'brokerage', label: 'Brokerage', cents: 1_318_000, categoryRole: 'investment' as const, asOf: '2 days ago' },
].map(account => ({ ...account, balance: formatBalance(account.cents), category: categoryLabels[account.categoryRole] }));

const byCategory = new Map<Category, number>();
for (const { categoryRole, cents } of accounts) {
  byCategory.set(categoryRole, (byCategory.get(categoryRole) ?? 0) + cents);
}
export const accountAllocation = Array.from(byCategory, ([id, cents]) => ({
  id, label: categoryLabels[id], color: `var(--ds-account-${id})`,
  value: { plot: cents / 100, display: formatBalance(cents) },
}));
export const totalNetWorth = formatBalance(accounts.reduce((sum, account) => sum + account.cents, 0));
