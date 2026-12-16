export function errorBody(code: string) {
  return {
    type: 'object',
    required: ['code'],
    properties: { code: { type: 'string', enum: [code] } },
  };
}
