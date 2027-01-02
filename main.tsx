import { render } from 'preact';
import './styles.css';
import { App } from './app';
import { fail, startStore } from './store';

// Set the theme synchronously so the very first paint already matches the system.
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
render(<App />, document.getElementById('root')!);
startStore().catch((e) => { document.body.textContent = `NEXUS could not load: ${(e as Error).message}`; fail(e); });
