export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      [
        'core',
        'tax',
        'stripe',
        'invoicing',
        'reporting',
        'webhooks',
        'postgres',
        'superpdp',
        'docs',
        'skill',
        'deps',
        'ci',
        'release',
        'main',
      ],
    ],
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
