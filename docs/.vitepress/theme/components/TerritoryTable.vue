<script setup lang="ts">
import { routeSale } from '@alk-innovations/stripe-france/reporting';
import { resolveTax } from '@alk-innovations/stripe-france/tax';
import { useData } from 'vitepress';
import { computed } from 'vue';

/** Every cell is an answer of the library, given when the site is built. */
const { lang } = useData();
const t = (en: string, fr: string) => (lang.value === 'fr' ? fr : en);

const DATE = '2027-09-01';
const groups = computed(() => [
  {
    country: 'FR',
    postalCode: '75001',
    name: t('Metropolitan France, Corsica', 'France métropolitaine, Corse'),
  },
  { country: 'MC', name: 'Monaco' },
  { country: 'GP', name: 'Guadeloupe, Martinique, Réunion' },
  { country: 'GF', name: t('French Guiana, Mayotte', 'Guyane, Mayotte') },
  { country: 'NC', name: t('Other overseas territories', 'Autres territoires d’outre-mer') },
  { country: 'BE', name: t('Another member state', 'Autre État membre') },
  { country: 'CH', name: t('Outside the European Union', 'Hors de l’Union européenne') },
]);

function answer(country: string, postalCode: string | undefined, type: 'company' | 'individual') {
  const vatNumber = country === 'BE' && type === 'company' ? 'BE0123456749' : undefined;
  const decision = resolveTax({
    seller: { country: 'FR', vatStatus: 'taxable', euConsumerSales: { taxedIn: 'france' } },
    customer: {
      type,
      address: { country, postalCode },
      vatNumber,
      vatNumberValidation: vatNumber && {
        status: 'valid',
        vatNumber,
        checkedAt: `${DATE}T09:00:00Z`,
        source: 'vies',
      },
    },
    serviceType: 'saas',
    transactionDate: DATE,
  });
  if (decision.status !== 'determined') return { vat: '?', channel: '?' };
  const route = routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  const channels = {
    electronic_invoice: t('Electronic invoice', 'Facture électronique'),
    invoice_data: t('Invoice data', 'Données de facture'),
    daily_totals: t('Daily totals', 'Totaux par jour'),
  };
  const percent = new Intl.NumberFormat(lang.value, {
    style: 'percent',
    maximumFractionDigits: 2,
  }).format((decision.rate ?? 0) / 100);
  return {
    vat:
      decision.rate !== null
        ? percent
        : decision.treatment === 'reverse_charge'
          ? t('Reverse charge', 'Autoliquidation')
          : t('No French VAT', 'Pas de TVA française'),
    channel:
      route.status === 'determined' ? channels[route.channel] : t('To be decided', 'À décider'),
  };
}
const rows = computed(() =>
  groups.value.map(({ country, postalCode, name }) => ({
    name,
    company: answer(country, postalCode, 'company'),
    consumer: answer(country, postalCode, 'individual'),
  })),
);
</script>

<template>
  <div class="scroll" tabindex="0" role="region" :aria-label="t('VAT by place', 'TVA par lieu')">
    <table>
      <thead>
        <tr>
          <th rowspan="2" scope="col">{{ t('Customer in', 'Lieu du client') }}</th>
          <th colspan="2" scope="colgroup">{{ t('Business', 'Entreprise') }}</th>
          <th colspan="2" scope="colgroup">{{ t('Consumer', 'Particulier') }}</th>
        </tr>
        <tr>
          <th scope="col">{{ t('VAT', 'TVA') }}</th>
          <th scope="col">{{ t('Reform', 'Réforme') }}</th>
          <th scope="col">{{ t('VAT', 'TVA') }}</th>
          <th scope="col">{{ t('Reform', 'Réforme') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.name">
          <th scope="row">{{ row.name }}</th>
          <td class="vat">{{ row.company.vat }}</td>
          <td>{{ row.company.channel }}</td>
          <td class="vat">{{ row.consumer.vat }}</td>
          <td>{{ row.consumer.channel }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.scroll {
  overflow-x: auto;
  margin: 28px 0 12px;
}
table {
  display: table;
  width: 100%;
  min-width: 760px;
  margin: 0;
  font-size: 15px;
}
th,
td {
  border: 0;
  border-bottom: 1px solid var(--vp-c-divider);
  padding: 13px 16px 13px 0;
}
thead th {
  background: none;
  color: var(--vp-c-text-2);
  font-size: 14px;
  font-weight: 500;
}
thead tr {
  border: 0;
}
tbody th {
  background: none;
  color: var(--vp-c-text-1);
  font-weight: 500;
}
td {
  color: var(--vp-c-text-2);
}
.vat {
  color: var(--vp-c-text-1);
  font-weight: 500;
}
</style>
