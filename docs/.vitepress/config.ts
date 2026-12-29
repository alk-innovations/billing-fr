import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type DefaultTheme, defineConfig, type HeadConfig } from 'vitepress';
import { type Locale, navOf, sidebarOf } from './navigation.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { version } = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string };

const repository = 'https://github.com/alk-innovations/billing-fr';
const base = '/billing-fr/';
const site = `https://alk-innovations.github.io${base}`;

const isPublished = version !== '0.0.0';

const themeOf = (locale: Locale): DefaultTheme.Config => ({
  nav: navOf(locale, version),
  sidebar: sidebarOf(locale),
});

export default defineConfig({
  base,
  title: 'Billing FR',
  description:
    'Open-source TypeScript toolkit for French VAT, electronic invoicing and e-reporting.',
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ['.generated/**', 'scripts/**', 'node_modules/**', 'README.md'],
  sitemap: { hostname: site },
  markdown: {
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
  },

  head: [
    ['link', { rel: 'icon', href: `${base}logo.svg`, type: 'image/svg+xml' }],
    ['meta', { name: 'theme-color', content: '#0f5c4a' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Billing FR' }],
    ['meta', { property: 'og:image', content: `${site}social.png` }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],

  transformHead({ pageData, title, description }): HeadConfig[] {
    const path = pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '');
    const english = path.replace(/^fr\//, '');
    const isTranslated = !english.startsWith('reference/api');
    return [
      // The API reference is the same text on both sides.
      ['link', { rel: 'canonical', href: site + (isTranslated ? path : english) }],
      ['meta', { property: 'og:url', content: site + path }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ...(isTranslated
        ? ([
            ['link', { rel: 'alternate', hreflang: 'en', href: site + english }],
            ['link', { rel: 'alternate', hreflang: 'fr', href: `${site}fr/${english}` }],
          ] satisfies HeadConfig[])
        : []),
      // For agents and people who prefer the source of the page.
      [
        'link',
        {
          rel: 'alternate',
          type: 'text/markdown',
          href: `${site}${path === '' || path.endsWith('/') ? `${path}index` : path}.md`,
        },
      ],
    ];
  },

  themeConfig: {
    logo: '/logo.svg',
    socialLinks: [
      { icon: 'github', link: repository },
      ...(isPublished
        ? [{ icon: 'npm', link: 'https://www.npmjs.com/package/@alk-innovations/billing-fr' }]
        : []),
    ],
    search: {
      provider: 'local',
      options: {
        locales: {
          fr: {
            translations: {
              button: { buttonText: 'Rechercher', buttonAriaLabel: 'Rechercher' },
              modal: {
                displayDetails: 'Afficher les détails',
                resetButtonTitle: 'Effacer la recherche',
                backButtonTitle: 'Fermer la recherche',
                noResultsText: 'Aucun résultat pour',
                footer: {
                  selectText: 'choisir',
                  navigateText: 'se déplacer',
                  closeText: 'fermer',
                },
              },
            },
          },
        },
      },
    },
    outline: { level: [2, 3] },
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en',
      themeConfig: {
        ...themeOf('en'),
        editLink: {
          pattern: `${repository}/edit/main/docs/:path`,
          text: 'Edit this page on GitHub',
        },
        footer: {
          message:
            'Independent project, published under the MIT license. Not affiliated with, endorsed by, or maintained by Stripe or the French tax administration.',
          copyright: '© 2026 ALK Innovations',
        },
      },
    },
    fr: {
      label: 'Français',
      lang: 'fr',
      description:
        'Boîte à outils TypeScript open source pour la TVA française, la facturation électronique et l’e-reporting.',
      themeConfig: {
        ...themeOf('fr'),
        editLink: {
          pattern: `${repository}/edit/main/docs/:path`,
          text: 'Modifier cette page sur GitHub',
        },
        footer: {
          message:
            'Projet indépendant, publié sous licence MIT. Ni affilié, ni approuvé, ni maintenu par Stripe ou par l’administration fiscale française.',
          copyright: '© 2026 ALK Innovations',
        },
        outline: { level: [2, 3], label: 'Sur cette page' },
        docFooter: { prev: 'Page précédente', next: 'Page suivante' },
        lastUpdated: { text: 'Mis à jour le' },
        darkModeSwitchLabel: 'Apparence',
        lightModeSwitchTitle: 'Passer au thème clair',
        darkModeSwitchTitle: 'Passer au thème sombre',
        sidebarMenuLabel: 'Menu',
        returnToTopLabel: 'Haut de page',
        langMenuLabel: 'Changer de langue',
        notFound: {
          title: 'Page introuvable',
          quote: 'Cette page n’existe pas, ou plus.',
          linkLabel: 'Retour à l’accueil',
          linkText: 'Retour à l’accueil',
        },
      },
    },
  },

  vite: {
    resolve: {
      alias: [
        { find: /^@alk-innovations\/billing-fr\/tax$/, replacement: `${root}src/tax/index.ts` },
        // Not the whole entry point: hashing needs Node.js.
        {
          find: /^@alk-innovations\/billing-fr\/reporting$/,
          replacement: `${root}src/reporting/route.ts`,
        },
      ],
    },
  },
});
