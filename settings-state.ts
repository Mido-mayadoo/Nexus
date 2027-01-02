import { signal } from '@preact/signals';
/** Lets the command palette and sidebar deep-link into a section of Settings. */
export const settingsSection = signal<string | null>(null);
