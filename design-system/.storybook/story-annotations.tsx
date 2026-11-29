import { Agentation } from 'agentation';
import { useLayoutEffect, useState } from 'react';

export default function StoryAnnotations({ storyId, label }: { storyId: string; label: string }) {
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const url = new URL(window.location.href);
    const original = url.hash;
    const scope = `#agentation-${encodeURIComponent(storyId)}`;

    // Stories share the iframe pathname. Agentation supports pathname + hash, not the id query.
    url.hash = scope;
    window.history.replaceState(window.history.state, '', url);
    setReady(true);

    return () => {
      const current = new URL(window.location.href);
      if (current.hash !== scope) return;
      current.hash = original;
      window.history.replaceState(window.history.state, '', current);
    };
  }, [storyId]);

  return ready ? <Agentation appName={`Doughbox Storybook · ${label}`} useHashLocation enableKeyboardShortcuts={false} /> : null;
}
