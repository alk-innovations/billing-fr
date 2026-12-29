import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import ArchitectureDiagram from './components/ArchitectureDiagram.vue';
import LandingHero from './components/LandingHero.vue';
import TerritoryTable from './components/TerritoryTable.vue';
import './style.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('ArchitectureDiagram', ArchitectureDiagram);
    app.component('LandingHero', LandingHero);
    app.component('TerritoryTable', TerritoryTable);
  },
} satisfies Theme;
