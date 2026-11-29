import { Activity, useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { Tabs } from '../src/navigation.js';

// Don't load an unvisited workspace. Once visited, retain its state in this session only;
// Activity hides its DOM and suspends its effects while another destination is visible.
function VisitedView({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  return active || visited ? <Activity mode={active ? 'visible' : 'hidden'}>{children}</Activity> : null;
}

export function WorkspaceTabs({ active, items, value, ...props }: ComponentProps<typeof Tabs> & { active: boolean; value: string }) {
  return <VisitedView active={active}>
    <Tabs {...props} value={value} keepMounted items={items.map(item => ({ ...item,
      content: <VisitedView active={item.id === value}>{item.content}</VisitedView>,
    }))} />
  </VisitedView>;
}
