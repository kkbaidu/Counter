import { defineConfig } from '@playwright/test';
// One worker: the tests share the database and the ports.
export default defineConfig({ testDir: 'tests', workers: 1, timeout: 120_000, expect: { timeout: 30_000 }, reporter: 'list' });
