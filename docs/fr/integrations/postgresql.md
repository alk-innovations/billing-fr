---
title: PostgreSQL
description: Créer les tables, et regarder ce qu’elles contiennent.
---

# PostgreSQL

Deux stockages ont besoin d’une base de données durable : la boîte de réception des webhooks, et les envois
de factures. Chaque étape est une seule requête SQL atomique : plusieurs workers peuvent donc se les
partager.

## Créer les tables

La bibliothèque ne modifie jamais votre schéma. Affichez le SQL, et copiez-le dans une migration :

```ts run
import { postgresSchemaSql } from '@alk-innovations/stripe-france/postgres';

const sql = postgresSchemaSql({ schema: 'billing' });
console.log(sql.match(/CREATE TABLE IF NOT EXISTS \S+/g));
// [
//   'CREATE TABLE IF NOT EXISTS "billing".stripe_france_webhook_inbox',
//   'CREATE TABLE IF NOT EXISTS "billing".stripe_france_submissions'
// ]
```

## Utiliser les stockages

`client` est n’importe quel objet qui a une méthode `query(text, values)`. Un `Pool` ou un `Client` de
[`pg`](https://node-postgres.com/) convient tel quel.

```ts
import { PostgresSubmissionStore, PostgresWebhookInbox } from '@alk-innovations/stripe-france/postgres';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const inbox = new PostgresWebhookInbox({ client: pool, schema: 'billing' });
export const store = new PostgresSubmissionStore({ client: pool, schema: 'billing' });
```

::: warning Pour les envois, pas le client d’une transaction ouverte
Un envoi doit être visible des autres workers avant que la facture parte. Dans une transaction, un rollback
ferait oublier une facture déjà envoyée.
:::

La boîte de réception, elle, peut utiliser le client d’une transaction, pour enregistrer un événement en
même temps que vos propres modifications.

## Regarder à l’intérieur

Les événements abandonnés :

```sql
SELECT key, type, object_id, error_code, attempts
  FROM stripe_france_webhook_inbox
 WHERE status = 'failed';
```

Une fois la cause corrigée, remettez-en un à traiter :

```ts
export const retry = (key: string) => inbox.replay(key);
```

Les envois dont l’issue n’est pas connue :

```sql
SELECT key, attempts, updated_at
  FROM stripe_france_submissions
 WHERE status = 'sending' AND lease_expires_at < now();
```

Ne modifiez pas ces lignes. Envoyez de nouveau la facture : la bibliothèque interroge d’abord la plateforme.

## Combien de temps les garder

- **Boîte de réception** : les événements traités peuvent être supprimés après 30 jours. Passé ce délai,
  Stripe ne livre plus un événement une nouvelle fois.
- **Envois** : gardez-les aussi longtemps que les factures. Ils empêchent un second envoi.

## Une autre base de données

Implémentez `WebhookInbox` et `SubmissionStore`. Les commentaires des types disent ce que chaque méthode
doit garantir. Le mot important est *atomique* : deux workers qui appellent au même moment doivent recevoir
des réponses différentes.
