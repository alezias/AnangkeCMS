import react from '@astrojs/react';
import { defineConfig } from 'astro/config';

export default defineConfig({ base: '/club', integrations: [react()] });
