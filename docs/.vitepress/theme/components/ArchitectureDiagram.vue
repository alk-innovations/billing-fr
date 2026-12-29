<script setup lang="ts">
import { useData } from 'vitepress';

const { lang } = useData();
const t = (en: string, fr: string) => (lang.value === 'fr' ? fr : en);
</script>

<template>
  <figure>
    <svg viewBox="0 0 720 300" role="img" :aria-label="t('Stripe sends events to your application. The library decides, checks and prepares. The platform sends to customers and to the administration.', 'Stripe envoie des événements à votre application. La bibliothèque décide, vérifie et prépare. La plateforme envoie aux clients et à l’administration.')">
      <defs>
        <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1l6 3-6 3" class="tip" />
        </marker>
      </defs>
      <rect class="app" x="178" y="14" width="344" height="272" rx="10" />
      <text class="caption" x="198" y="42">{{ t('Your application', 'Votre application') }}</text>

      <g>
        <rect class="outside" x="4" y="116" width="116" height="60" rx="6" />
        <text x="62" y="151">Stripe</text>
        <rect class="outside" x="590" y="116" width="126" height="60" rx="6" />
        <text x="653" y="151">{{ t('Platform', 'Plateforme') }}</text>
        <rect class="box" x="198" y="60" width="140" height="52" rx="6" />
        <text x="268" y="91">{{ t('Webhook inbox', 'Événements reçus') }}</text>
        <rect class="box" x="362" y="60" width="140" height="52" rx="6" />
        <text x="432" y="91">{{ t('Your worker', 'Votre worker') }}</text>
        <rect class="box" x="198" y="210" width="140" height="56" rx="6" />
        <text x="268" y="243">{{ t('VAT decision', 'Décision de TVA') }}</text>
        <rect class="box" x="362" y="210" width="140" height="56" rx="6" />
        <text x="432" y="243">{{ t('Invoice, checked', 'Facture vérifiée') }}</text>
      </g>
      <g class="links">
        <path d="M120 134C150 130 160 86 194 86" />
        <path d="M338 86H358" />
        <path d="M414 112C402 160 300 160 280 206" />
        <path d="M436 112V206" />
        <path d="M194 238C160 238 150 166 124 162" />
        <path d="M502 238C550 238 550 150 586 148" />
      </g>
      <text class="small" x="150" y="262">{{ t('tax rates', 'taux') }}</text>
      <text class="small" x="556" y="262">{{ t('once each', 'une seule fois') }}</text>
      <text class="small" x="653" y="200">{{ t('customer,', 'client,') }}</text>
      <text class="small" x="653" y="218">{{ t('administration', 'administration') }}</text>
    </svg>
  </figure>
</template>

<style scoped>
figure {
  overflow-x: auto;
  margin: 28px 0;
}
svg {
  display: block;
  width: 100%;
  min-width: 600px;
}
text {
  fill: var(--vp-c-text-1);
  font-size: 14px;
  font-weight: 500;
  text-anchor: middle;
}
.caption {
  fill: var(--vp-c-text-2);
  text-anchor: start;
}
.small {
  fill: var(--vp-c-text-2);
  font-size: 12.5px;
  font-weight: 400;
}
rect {
  fill: var(--vp-c-bg);
  stroke: var(--vp-c-brand-1);
  stroke-width: 1.3;
}
.app {
  fill: var(--vp-c-bg-alt);
  stroke: var(--vp-c-divider);
}
.outside {
  stroke: var(--vp-c-text-3);
}
.links path,
.tip {
  fill: none;
  stroke: var(--vp-c-text-2);
  stroke-width: 1.4;
}
.links path {
  marker-end: url("#arrow");
}
</style>
