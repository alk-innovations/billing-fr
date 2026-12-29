<script setup lang="ts">
import { type ReportingRoute, routeSale } from '@alk-innovations/stripe-france/reporting';
import { resolveTax } from '@alk-innovations/stripe-france/tax';
import { useData } from 'vitepress';
import { computed, ref } from 'vue';

/** Runs the library itself, in the browser. Nothing here knows a tax rule. */
const { lang } = useData();
const isFrench = computed(() => lang.value === 'fr');
const t = (en: string, fr: string) => (isFrench.value ? fr : en);

const PLACES = {
  paris: { country: 'FR', postalCode: '75001', name: 'Paris' },
  monaco: { country: 'MC', postalCode: '98000', name: 'Monaco' },
  guadeloupe: { country: 'FR', postalCode: '97110', name: 'Guadeloupe' },
  martinique: { country: 'FR', postalCode: '97200', name: 'Martinique' },
  reunion: { country: 'FR', postalCode: '97400', name: 'La Réunion' },
  guyane: { country: 'FR', postalCode: '97300', name: 'Guyane' },
  mayotte: { country: 'FR', postalCode: '97600', name: 'Mayotte' },
  noumea: { country: 'NC', postalCode: '98800', name: 'Nouvelle-Calédonie' },
  brussels: { country: 'BE', postalCode: '1000', name: 'Bruxelles' },
  geneva: { country: 'CH', postalCode: '1200', name: 'Genève' },
} as const;
const ENGLISH: Partial<Record<keyof typeof PLACES, string>> = {
  reunion: 'Réunion',
  guyane: 'French Guiana',
  noumea: 'New Caledonia',
  brussels: 'Brussels',
  geneva: 'Geneva',
};
type Place = keyof typeof PLACES;
type Kind = 'company' | 'association' | 'individual';

const place = ref<Place>('guadeloupe');
const kind = ref<Kind>('company');
const hasVatNumber = ref(true);

const kinds = computed(() => [
  { value: 'company' as const, label: t('Company', 'Entreprise') },
  { value: 'association' as const, label: t('Association', 'Association') },
  { value: 'individual' as const, label: t('Consumer', 'Particulier') },
]);
const asksVatNumber = computed(() => place.value === 'brussels' && kind.value !== 'individual');

const TODAY = '2026-12-29';
const decision = computed(() => {
  const { country, postalCode } = PLACES[place.value];
  const vatNumber = asksVatNumber.value && hasVatNumber.value ? 'BE0123456749' : undefined;
  return resolveTax({
    seller: { country: 'FR', vatStatus: 'taxable', euConsumerSales: { taxedIn: 'france' } },
    customer: {
      type: kind.value,
      address: { country, postalCode },
      vatNumber,
      vatNumberValidation: vatNumber && {
        status: 'valid',
        vatNumber,
        checkedAt: `${TODAY}T09:00:00Z`,
        source: 'vies',
      },
    },
    serviceType: 'saas',
    transactionDate: TODAY,
  });
});
const route = computed<ReportingRoute | null>(() =>
  decision.value.status === 'determined'
    ? routeSale({
        decision: decision.value,
        seller: { companySize: 'small', vatDueOn: 'receipt' },
        directory: 'reachable',
      })
    : null,
);

const PRICE = 10000;
const money = (cents: number) =>
  new Intl.NumberFormat(isFrench.value ? 'fr-FR' : 'en-IE', {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
const rate = computed(() => (decision.value.status === 'determined' ? decision.value.rate : null));
const vat = computed(() => Math.round((PRICE * (rate.value ?? 0)) / 100));
const percent = computed(() =>
  new Intl.NumberFormat(isFrench.value ? 'fr-FR' : 'en-IE', {
    style: 'percent',
    maximumFractionDigits: 2,
  }).format((rate.value ?? 0) / 100),
);

const vatLabel = computed(() => {
  const { value } = decision;
  if (value.status !== 'determined') return t('VAT', 'TVA');
  if (value.rate !== null) return `${t('VAT', 'TVA')} ${percent.value}`;
  return value.treatment === 'reverse_charge'
    ? t('Reverse charge', 'Autoliquidation')
    : t('No French VAT', 'Pas de TVA française');
});

const question = computed(() => {
  const { value } = decision;
  if (value.status !== 'missing_information') return null;
  return value.missing.some((field) => field.startsWith('customer.vatStatus'))
    ? t(
        'Does this customer have an activity subject to VAT? The library asks instead of guessing.',
        'Ce client a-t-il une activité soumise à la TVA ? La bibliothèque le demande au lieu de deviner.',
      )
    : t(
        'A valid VAT number is needed. The library asks instead of guessing.',
        'Il faut un numéro de TVA valide. La bibliothèque le demande au lieu de deviner.',
      );
});

const reporting = computed(() => {
  const { value } = route;
  if (!value) return null;
  if (value.status === 'manual_review') {
    return t(
      'Needs a person: no official text settles it',
      'À décider : aucun texte officiel ne tranche',
    );
  }
  if (value.status === 'missing_information') {
    return t('Depends on the VAT status of the customer', 'Dépend du statut de TVA du client');
  }
  return {
    electronic_invoice: t('Electronic invoice to the customer', 'Facture électronique au client'),
    invoice_data: t(
      'Invoice data to the administration',
      'Données de la facture à l’administration',
    ),
    daily_totals: t('Daily totals to the administration', 'Totaux par jour à l’administration'),
  }[value.channel];
});
const sources = computed(() =>
  decision.value.status === 'determined' ? decision.value.legalReferences : [],
);
const nameOf = (key: Place) => (isFrench.value ? undefined : ENGLISH[key]) ?? PLACES[key].name;
</script>

<template>
  <div class="demo">
    <form class="controls" @submit.prevent>
      <fieldset>
        <legend>{{ t('Your customer', 'Votre client') }}</legend>
        <div class="kinds">
          <label v-for="option in kinds" :key="option.value">
            <input v-model="kind" type="radio" name="kind" :value="option.value" />
            <span>{{ option.label }}</span>
          </label>
        </div>
      </fieldset>
      <label class="place">
        <span>{{ t('Located in', 'Lieu') }}</span>
        <select v-model="place">
          <option v-for="(_, key) in PLACES" :key="key" :value="key">{{ nameOf(key) }}</option>
        </select>
      </label>
      <label v-if="asksVatNumber" class="number">
        <input v-model="hasVatNumber" type="checkbox" />
        {{ t('Valid VAT number', 'Numéro de TVA valide') }}
      </label>
    </form>

    <div class="slip" aria-live="polite">
      <Transition name="print" mode="out-in">
        <div :key="`${kind}-${place}-${hasVatNumber}`">
          <dl class="amounts">
            <div>
              <dt>{{ t('Subscription, 1 month', 'Abonnement, 1 mois') }}</dt>
              <dd>{{ money(PRICE) }}</dd>
            </div>
            <div :class="{ unknown: decision.status !== 'determined' }">
              <dt>{{ vatLabel }}</dt>
              <dd v-if="decision.status !== 'determined'">?</dd>
              <dd v-else-if="rate === null" class="none">{{ t('none', 'aucune') }}</dd>
              <dd v-else>{{ money(vat) }}</dd>
            </div>
            <div class="total">
              <dt>Total</dt>
              <dd>{{ decision.status === 'determined' ? money(PRICE + vat) : '?' }}</dd>
            </div>
          </dl>
          <p v-if="question" class="question">{{ question }}</p>
          <dl v-else class="why">
            <template v-if="decision.status === 'determined'">
              <dt>{{ t('Rule', 'Règle') }}</dt>
              <dd><code>{{ decision.ruleId }}</code></dd>
              <dt>Source</dt>
              <dd>
                <a :href="sources[0]?.url" target="_blank" rel="noreferrer">{{ sources[0]?.title }}</a>
                {{ sources.length > 1 ? t(`and ${sources.length - 1} more`, `et ${sources.length - 1} autres`) : '' }}
              </dd>
              <dt>{{ t('Reform', 'Réforme') }}</dt>
              <dd>{{ reporting }}</dd>
            </template>
          </dl>
        </div>
      </Transition>
    </div>
    <p class="caption">
      {{
        t(
          'Calculated on this page by the library, for a sale of 29 December 2026.',
          'Calculé dans cette page par la bibliothèque, pour une vente du 29 décembre 2026.',
        )
      }}
    </p>
  </div>
</template>

<style scoped>
.demo {
  font-size: 15px;
}
.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 16px 20px;
  align-items: end;
  margin-bottom: 20px;
}
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}
legend,
.place span {
  display: block;
  margin-bottom: 6px;
  padding: 0;
  color: var(--vp-c-text-2);
  font-size: 14px;
}
.kinds {
  display: flex;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
}
.kinds input {
  position: absolute;
  opacity: 0;
}
.kinds span {
  display: block;
  padding: 7px 12px;
  border-radius: 5px;
  cursor: pointer;
}
.kinds span:hover {
  color: var(--vp-c-brand-1);
}
.kinds input:checked + span {
  background: var(--vp-button-brand-bg);
  color: #fff;
}
.kinds input:focus-visible + span {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.place {
  flex: 1 1 150px;
}
select {
  width: 100%;
  height: 40px;
  padding: 0 32px 0 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg)
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8' fill='none' stroke='%23708a80' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1.5l5 5 5-5'/%3E%3C/svg%3E")
    no-repeat right 12px center / 11px;
  color: var(--vp-c-text-1);
  appearance: none;
}
select:hover {
  border-color: var(--vp-c-brand-1);
}
.number {
  display: flex;
  flex-basis: 100%;
  gap: 8px;
  align-items: center;
}
.number input {
  width: 16px;
  height: 16px;
  accent-color: var(--vp-button-brand-bg);
}

/* A till slip: the toothed edge is cut with a mask, so that the shadow follows it. */
.slip {
  --tooth: 9px;
  filter: drop-shadow(0 14px 22px rgb(10 45 36 / 16%));
}
.slip > div {
  min-height: 288px;
  padding: 28px 28px 34px;
  background: var(--slip-bg);
  mask:
    linear-gradient(#000 0 0) top / 100% calc(100% - var(--tooth)) no-repeat,
    conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom /
      calc(2 * var(--tooth)) var(--tooth) repeat-x;
}
dl {
  margin: 0;
}
dd {
  margin: 0;
}
.amounts {
  font-variant-numeric: tabular-nums;
}
.amounts > div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 9px 0;
}
.amounts dd {
  font-weight: 500;
}
.amounts .none {
  color: var(--vp-c-text-2);
  font-weight: 400;
}
.amounts .unknown {
  color: var(--vp-c-warning-1);
}
.amounts .total {
  margin-top: 6px;
  padding-top: 16px;
  border-top: 1px dashed var(--slip-edge);
  font-size: 22px;
  font-weight: 600;
}
.amounts .total dd {
  font-weight: 600;
}
.question {
  margin: 16px 0 0;
  padding: 12px 14px;
  border-radius: 6px;
  background: var(--vp-c-warning-soft);
  color: var(--vp-c-warning-1);
}
.why {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 16px;
  margin-top: 18px;
  color: var(--vp-c-text-2);
  font-size: 14px;
}
.why dd {
  color: var(--vp-c-text-1);
}
.why code {
  padding: 0;
  background: none;
  font-size: 13px;
}
.why a {
  color: var(--vp-c-brand-1);
}
.caption {
  margin: 18px 0 0;
  color: var(--vp-c-text-3);
  font-size: 13px;
}

/* Each change prints a new slip. */
.print-enter-active {
  transition: clip-path 0.38s cubic-bezier(0.16, 1, 0.3, 1);
}
.print-enter-from {
  clip-path: inset(0 0 100% 0);
}
.print-enter-to {
  clip-path: inset(0 0 0 0);
}
@media (prefers-reduced-motion: reduce) {
  .print-enter-active {
    transition: none;
  }
}
@media (max-width: 480px) {
  .kinds {
    width: 100%;
  }
  .kinds label {
    flex: 1;
    text-align: center;
  }
  fieldset {
    width: 100%;
  }
  .slip > div {
    padding-inline: 20px;
  }
}
</style>
