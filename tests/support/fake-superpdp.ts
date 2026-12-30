import { Ajv } from 'ajv';
import api from '../contracts/superpdp/api.json' with { type: 'json' };

/** Checks data against the schemas SUPER PDP publishes. */
const ajv = new Ajv({ strict: false, formats: { date: true, 'date-time': true, decimal: true } });
ajv.addSchema(api, 'api');

export function assertSchema(schema: string, value: unknown): void {
  if (!ajv.validate({ $ref: `api#/schemas/${schema}` }, value)) {
    throw new Error(`Not a ${schema}: ${ajv.errorsText()}`);
  }
}

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Headers;
  readonly body: string;
}

type Answer = Response | Error;
type Handler = (request: RecordedRequest) => Answer | unknown;

/**
 * A stand-in for the SUPER PDP API. Every request and every answer is checked against the published
 * API description, so a test cannot pass with a parameter or a field that does not exist.
 */
export class FakeSuperPdp {
  readonly requests: RecordedRequest[] = [];
  readonly #handlers = new Map<string, Handler[]>();
  tokens = 0;
  expiresIn = 1800;

  constructor(environment: 'sandbox' | 'production' = 'sandbox') {
    this.always('GET /v1.beta/companies/me', () => company(environment));
  }

  /** Answers every request to an operation this way. */
  always(operation: string, handler: Handler): this {
    this.#handlers.set(operation, [handler]);
    return this;
  }

  /** Answers the next requests to an operation in this order. The last answer is repeated. */
  sequence(operation: string, ...handlers: Handler[]): this {
    this.#handlers.set(operation, handlers);
    return this;
  }

  /** Requests other than the ones for a token and for the environment. */
  get calls(): RecordedRequest[] {
    return this.requests.filter(
      ({ path }) => path !== '/oauth2/token' && path !== '/v1.beta/companies/me',
    );
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://api.superpdp.tech') throw new Error('Unexpected server');
    const request: RecordedRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: new Headers(init?.headers),
      body: String(init?.body ?? ''),
    };
    this.requests.push(request);
    const operation = `${request.method} ${request.path.replace(/\/\d+$/, '/{id}')}`;
    const handlers = this.#handlers.get(operation);
    const handler = handlers && handlers.length > 1 ? handlers.shift() : handlers?.[0];
    if (request.path === '/oauth2/token') {
      if (handler) return respond(handler(request));
      this.tokens += 1;
      return Response.json({
        access_token: `token-${this.tokens}`,
        token_type: 'bearer',
        expires_in: this.expiresIn,
      });
    }
    const description = checkRequest(operation, request);
    if (!handler) throw new Error(`No answer for ${operation}`);
    const answer = handler(request);
    if (!(answer instanceof Response) && !(answer instanceof Error)) {
      if (!description.response) throw new Error(`${operation} answers nothing`);
      assertSchema(description.response, answer);
    }
    return respond(answer);
  };
}

function respond(answer: Answer | unknown): Response {
  if (answer instanceof Error) throw answer;
  return answer instanceof Response ? answer : Response.json(answer);
}

interface Operation {
  readonly query: Readonly<Record<string, object>>;
  readonly required: readonly string[];
  readonly contentTypes: readonly string[];
  readonly body?: object;
  /** Left out when the answer is empty. */
  readonly response?: string;
}

/** The API ignores unknown fields in silence, so the schemas alone would not catch a wrong name. */
function closed(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(closed);
  if (typeof schema !== 'object' || schema === null) return schema;
  const reference = '$ref' in schema && String(schema.$ref).replace('#/schemas/', '');
  if (reference) return closed(api.schemas[reference as keyof typeof api.schemas]);
  const copy: Record<string, unknown> = Object.fromEntries(
    Object.entries(schema).map(([key, item]) => [key, closed(item)]),
  );
  if (!('properties' in schema)) return copy;
  // The API fills in what is read-only, even when its description calls it required.
  const properties = Object.fromEntries(
    Object.entries(copy['properties'] as Record<string, { readOnly?: boolean }>).filter(
      ([, item]) => !item.readOnly,
    ),
  );
  const required = ((copy['required'] ?? []) as string[]).filter((name) => name in properties);
  return { ...copy, properties, required, additionalProperties: false };
}

function checkRequest(name: string, request: RecordedRequest): Operation {
  const operation = (api.operations as Readonly<Record<string, Operation>>)[name];
  if (!operation) throw new Error(`Not in the API description: ${name}`);
  for (const [parameter, value] of Object.entries(request.query)) {
    const schema = operation.query[parameter];
    if (!schema) throw new Error(`Unknown query parameter: ${parameter}`);
    const isNumber = 'type' in schema && schema.type === 'integer';
    const resolved = JSON.parse(JSON.stringify(schema).replaceAll('#/schemas/', 'api#/schemas/'));
    if (!ajv.validate(resolved, isNumber ? Number(value) : value)) {
      throw new Error(`Invalid query parameter ${parameter}: ${ajv.errorsText()}`);
    }
  }
  for (const parameter of operation.required) {
    if (!(parameter in request.query)) throw new Error(`Missing query parameter: ${parameter}`);
  }
  const contentType = request.headers.get('content-type');
  if (contentType && !operation.contentTypes.includes(contentType)) {
    throw new Error(`Unsupported content type: ${contentType}`);
  }
  if (operation.body && !ajv.validate(closed(operation.body) as object, JSON.parse(request.body))) {
    throw new Error(`Invalid body: ${ajv.errorsText()}`);
  }
  return operation;
}

/** An error in the format of the API. */
export function failure(
  status: number,
  options: { message?: string; code?: number; headers?: Record<string, string> } = {},
): Response {
  const { headers, ...rest } = options;
  const body = { http_status_code: status, message: 'failed', ...rest };
  assertSchema('http_ko', body);
  return Response.json(body, { status, ...(headers && { headers }) });
}

const company = (environment: 'sandbox' | 'production') => ({
  id: 1,
  env: environment,
  number: '100000009',
  number_scheme: environment === 'sandbox' ? 'sandbox' : 'fr_siren',
  formal_name: 'Exemple SaaS SAS',
  trade_name: 'Exemple',
  address: '1 rue de l’Exemple',
  city: 'Paris',
  country: 'FR',
  postcode: '75001',
  created_at: '2026-09-01T08:00:00Z',
  has_vat_on_debits: false,
  vat_regime: 'monthly',
});

export const sentInvoice = (
  id: number,
  externalId?: string,
  createdAt = '2026-12-29T10:00:00Z',
) => ({
  id,
  company_id: 1,
  created_at: createdAt,
  direction: 'out',
  ...(externalId && { external_id: externalId }),
});

export const invoiceEvent = (id: number, statusCode: string, extra: object = {}) => ({
  id,
  invoice_id: 7,
  status_code: statusCode,
  status_text: statusCode,
  created_at: '2026-12-29T10:00:00Z',
  ...extra,
});

export const page = (data: object[], more: { before?: boolean; after?: boolean } = {}) => ({
  count: data.length,
  data,
  has_before: more.before ?? false,
  has_after: more.after ?? false,
});

/** A sale abroad of 20 EUR to a Belgian business, as it was declared. */
export const declaration = (id: number, externalId: string, extra: object = {}) => ({
  id,
  external_id: externalId,
  status: 'pending',
  direction: 'out',
  number: 'EXEMPLE-0042',
  issue_date: '2026-12-29',
  type_code: '380',
  business_process: { id: 'S1', type_id: 'urn.cpro.gouv.fr:1p0:ereporting' },
  seller: { country: 'FR' },
  buyer: { country: 'BE', company_id: 'BE0123456749', company_id_scheme_id: '0223' },
  total: { tax_exclusive_amount: '20.00', tax_amount: '0.00' },
  tax_subtotals: [],
  ...extra,
});

/** Entries of the French directory, with whether they are active. */
export const directoryEntries = (...found: [identifier: string, isActive: boolean][]) => ({
  data: found.map(([identifier, is_active]) => ({
    company: {
      address: '2 avenue du Modèle',
      city: 'Lyon',
      country: 'FR',
      formal_name: 'Cliente Exemple SARL',
      number: '200000008',
      postcode: '69001',
    },
    identifier,
    is_active,
  })),
});
