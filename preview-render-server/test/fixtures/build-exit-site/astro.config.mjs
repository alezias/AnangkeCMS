import { defineConfig } from 'astro/config';

// An integration that starts an interval when Astro is set up and never clears it, as a file watcher left running
// would. The build writes its output, but Node keeps running while the interval is open.
const keepsTimerOpen = {
  name: 'keeps-timer-open',
  hooks: {
    'astro:config:setup'() {
      setInterval(() => {}, 60_000);
    },
  },
};

export default defineConfig({ integrations: [keepsTimerOpen] });
