<script setup lang="ts">
import { useData, withBase } from 'vitepress';
import { computed, ref } from 'vue';
import SaleSlip from './SaleSlip.vue';

const { lang } = useData();
const isFrench = computed(() => lang.value === 'fr');
const command = 'npm install @alk-innovations/billing-fr';
const isCopied = ref(false);

async function copy() {
  await navigator.clipboard.writeText(command);
  isCopied.value = true;
  setTimeout(() => {
    isCopied.value = false;
  }, 2000);
}

const text = computed(() =>
  isFrench.value
    ? {
        title: 'TVA française, facturation électronique et e-reporting.',
        lead: 'Billing FR est une boîte à outils TypeScript open source pour la facturation que vous avez déjà. Elle décide la TVA de chaque vente avec sa source officielle, y compris à Monaco et outre-mer, que Stripe Tax ne calcule pas. Elle transforme ensuite vos factures Stripe en factures électroniques.',
        start: 'Démarrer',
        guide: 'Lire le guide',
        copy: 'Copier la commande',
        copied: 'Copié',
        note: 'Projet indépendant, sans lien avec Stripe ni avec l’administration fiscale.',
      }
    : {
        title: 'French VAT, electronic invoicing and e-reporting.',
        lead: 'Billing FR is an open-source TypeScript toolkit for the billing you already have. It decides the VAT of each sale with its official source, even in Monaco and the overseas territories, which Stripe Tax does not calculate. Then it turns your Stripe invoices into electronic invoices.',
        start: 'Get started',
        guide: 'Read the guide',
        copy: 'Copy the command',
        copied: 'Copied',
        note: 'Independent project, with no link to Stripe or the French tax administration.',
      },
);
const link = (path: string) => withBase(`${isFrench.value ? '/fr' : ''}${path}`);
</script>

<template>
  <section class="hero">
    <div class="pitch">
      <h1>{{ text.title }}</h1>
      <p class="lead">{{ text.lead }}</p>
      <div class="actions">
        <a class="primary" :href="link('/guide/quickstart')">{{ text.start }}</a>
        <a class="secondary" :href="link('/guide/introduction')">{{ text.guide }}</a>
      </div>
      <div class="install">
        <code>{{ command }}</code>
        <button type="button" :aria-label="text.copy" @click="copy">
          <svg v-if="!isCopied" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h8" />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5 9-11" /></svg>
        </button>
        <span class="visually-hidden" role="status">{{ isCopied ? text.copied : '' }}</span>
      </div>
      <p class="note">{{ text.note }}</p>
    </div>
    <SaleSlip />
  </section>
</template>

<style scoped>
.hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 560px);
  gap: 80px;
  align-items: center;
  padding: 72px 0 24px;
}
.hero h1 {
  margin: 0;
  font-size: clamp(32px, 4.4vw, 50px);
  line-height: 1.08;
  letter-spacing: -0.03em;
}
.lead {
  margin: 24px 0 0;
  max-width: 56ch;
  color: var(--vp-c-text-2);
  font-size: 18px;
  line-height: 1.6;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 32px;
}
.actions a {
  padding: 10px 20px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-weight: 500;
  text-decoration: none;
  transition: background-color 0.15s, border-color 0.15s;
}
.actions .primary {
  background: var(--vp-button-brand-bg);
  color: #fff;
}
.actions .primary:hover {
  background: var(--vp-button-brand-hover-bg);
}
.actions .secondary {
  border-color: var(--vp-c-divider);
  color: var(--vp-c-text-1);
}
.actions .secondary:hover {
  border-color: var(--vp-c-brand-1);
}
.install {
  display: flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  max-width: 100%;
  margin-top: 24px;
  padding: 4px 4px 4px 14px;
  border-radius: 6px;
  background: var(--vp-c-bg-alt);
}
.install code {
  overflow-x: auto;
  padding: 0;
  background: none;
  color: var(--vp-c-text-1);
  font-size: 13.5px;
  white-space: nowrap;
}
.install button {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 4px;
  color: var(--vp-c-text-2);
}
.install button:hover {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.install svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.note {
  margin: 20px 0 0;
  color: var(--vp-c-text-3);
  font-size: 14px;
}
@media (max-width: 960px) {
  .hero {
    grid-template-columns: minmax(0, 1fr);
    gap: 48px;
    padding-top: 40px;
  }
}
</style>
